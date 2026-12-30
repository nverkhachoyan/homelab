import type { IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { readBody, z } from "../../server/sdk.js";
import type { FrigateFeed } from "./activity.js";
import { AnswerCache } from "./cache.js";
import type { FrigateClient } from "./client.js";
import {
  CAMERA_NAME,
  EVENT_ID,
  listConfiguredCameras,
  listSeenCameras,
  normalizeEvents,
} from "./normalize.js";
import { rewritePlaylist } from "./playlist.js";
import {
  joinSegments,
  listFrames,
  listRecordedDays,
  listVideos,
  PREVIEW_FILE,
  previewTarget,
} from "./recordings.js";
import { offersToSend, offersToTalk } from "./sdp.js";
import type {
  FrigateCameras,
  FrigatePreviews,
  FrigateRecordedDays,
  FrigateRecordedEvents,
  FrigateRecordings,
} from "./types.js";

const LIVE_FILE = /^(?:stream\.m3u8|hls\/(?:playlist\.m3u8|init\.mp4|segment\.(?:ts|m4s)))$/;
const VOD_FILE =
  /^start\/\d{1,12}(?:\.\d{1,9})?\/end\/\d{1,12}(?:\.\d{1,9})?\/[A-Za-z0-9_-]+\.(?:m3u8|m4s|mp4|ts|aac|vtt)$/;
const RANGE_HEADERS = ["range", "if-range"];
const MEDIA_HEADERS = [
  "content-type",
  "content-length",
  "content-range",
  "accept-ranges",
  "etag",
  "last-modified",
];
const NO_STORE = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const JPEG = { "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff" };

const MAX_SDP_BYTES = 64 * 1024;
const offerSchema = z.object({ sdp: z.string() });

/** Offering to watch a camera changes nothing. Talking through it has a route of its own. */
export const WEBRTC_ROUTE = /^\/cameras\/[^/]+\/webrtc$/;
export const TALK_ROUTE = /^\/cameras\/[^/]+\/talk$/;

const MAX_RECORDINGS_SPAN_S = 26 * 60 * 60;
/** About 200 MB in full quality, and all of it passes through the hub. */
const MAX_CLIP_S = 10 * 60;
const HOUR_S = 60 * 60;
const FRESH_MS = 20_000;
/** What is over only changes when Frigate deletes it to make room. */
const SETTLED_MS = 2 * 60_000;
/** The heights stills are made in: one for scrubbing, and the camera's own. */
const STILL_QUERY = { small: "?height=360", full: "" };

const flag = z.enum(["0", "1", "true", "false"]).transform((v) => (/1|true/.test(v) ? "1" : "0"));
const TIMESTAMP = /^\d{1,12}(\.\d{1,9})?$/;
const timestamp = z.string().regex(TIMESTAMP);
const eventsQuery = z.object({
  label: z
    .string()
    .regex(/^[\p{L}\p{N} _-]{1,64}$/u)
    .optional(),
  camera: z.string().regex(CAMERA_NAME).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25).transform(String),
  has_clip: flag.optional(),
  has_snapshot: flag.optional(),
  before: timestamp.optional(),
  after: timestamp.optional(),
});

const recordingsQuery = z
  .object({ after: timestamp.transform(Number), before: timestamp.transform(Number) })
  .refine(({ after, before }) => before > after && before - after <= MAX_RECORDINGS_SPAN_S, {
    message: "ask for up to 26 hours",
  });

const daysQuery = z.object({
  timezone: z
    .string()
    .regex(/^[A-Za-z0-9_+/-]{1,64}$/)
    .refine(isTimeZone, { message: "unknown time zone" }),
});

function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** How long an answer about the time until `before` stays true. */
const lifetime = (before: number) => (before < Date.now() / 1000 - HOUR_S ? SETTLED_MS : FRESH_MS);

function readQuery<Schema extends z.ZodType>(c: Context, schema: Schema): z.output<Schema> {
  const query = schema.safeParse(c.req.query());
  if (!query.success) throw new HTTPException(400, { message: z.prettifyError(query.error) });
  return query.data;
}

function readParam(c: Context, name: string, pattern: RegExp): string {
  const value = c.req.param(name) ?? "";
  if (!pattern.test(value)) throw new HTTPException(400, { message: `invalid ${name}` });
  return value;
}

function sendBody(c: Context, upstream: IncomingMessage, headers: Record<string, string>) {
  const status = upstream.statusCode as ContentfulStatusCode;
  if (c.req.method === "HEAD") {
    upstream.destroy();
    return c.body(null, status, headers);
  }
  return c.body(Readable.toWeb(upstream) as ReadableStream, status, headers);
}

export interface FrigateRoutesOptions {
  feed: FrigateFeed;
  client?: FrigateClient;
  doorbell?: string;
}

export function addFrigateRoutes(
  app: Hono,
  { feed, client, doorbell }: FrigateRoutesOptions,
): void {
  const answers = new AnswerCache();

  const requireClient = () => {
    if (!client) throw new HTTPException(503, { message: "The Frigate url is not configured" });
    return client;
  };

  const sendImage = async (c: Context, target: string, cacheControl: string) => {
    const upstream = await requireClient().open(target, { signal: c.req.raw.signal });
    const length = upstream.headers["content-length"];
    return sendBody(c, upstream, {
      ...JPEG,
      "Cache-Control": cacheControl,
      ...(length ? { "Content-Length": length } : {}),
    });
  };

  const sendMedia = async (c: Context, target: string) => {
    const pick = (names: string[], read: (name: string) => string | undefined) =>
      Object.fromEntries(names.flatMap((name) => (read(name) ? [[name, read(name) ?? ""]] : [])));
    const upstream = await requireClient().open(target, {
      headers: pick(RANGE_HEADERS, (name) => c.req.header(name)),
      signal: c.req.raw.signal,
    });
    return sendBody(c, upstream, {
      ...NO_STORE,
      ...pick(MEDIA_HEADERS, (name) => upstream.headers[name] as string | undefined),
    });
  };

  const sendHls = async (c: Context, root: string, file: string, query = "") => {
    const target = `${root}${file}${query}`;
    if (!file.endsWith(".m3u8")) return sendMedia(c, target);
    const frigate = requireClient();
    const playlist = await frigate.getText(target, { signal: c.req.raw.signal });
    const body = rewritePlaylist(playlist, frigate.resolve(target), frigate.resolve(root).pathname);
    return c.body(body, 200, { ...NO_STORE, "Content-Type": "application/vnd.apple.mpegurl" });
  };

  app.get("/cameras", async (c) => {
    if (!client) {
      const cameras = listSeenCameras(feed.getActivity());
      return c.json({ configured: false, cameras } satisfies FrigateCameras);
    }
    const { signal } = c.req.raw;
    const [config, stats] = await Promise.all([
      client.getJson("/api/config", signal),
      client.getJson("/api/stats", signal).catch(() => undefined),
    ]);
    const cameras = listConfiguredCameras(config, { stats, doorbell });
    return c.json({ configured: true, cameras } satisfies FrigateCameras);
  });

  app.get("/events", async (c) => {
    const query = readQuery(c, eventsQuery);
    const params = new URLSearchParams(
      Object.entries(query).filter((entry): entry is [string, string] => Boolean(entry[1])),
    );
    const rows = await requireClient().getJson(`/api/events?${params}`, c.req.raw.signal);
    return c.json({ events: normalizeEvents(rows) } satisfies FrigateRecordedEvents);
  });

  app.get("/events/:id", async (c) => {
    const id = readParam(c, "id", EVENT_ID);
    const row = await requireClient().getJson(`/api/events/${id}`, c.req.raw.signal);
    const [event] = normalizeEvents([row]);
    if (!event) throw new HTTPException(502, { message: "Frigate sent an invalid answer" });
    return c.json(event);
  });

  for (const image of ["thumbnail", "snapshot"]) {
    app.get(`/events/:id/${image}`, (c) => {
      const id = readParam(c, "id", EVENT_ID);
      return sendImage(c, `/api/events/${id}/${image}.jpg`, "private, max-age=3600");
    });
  }

  app.get("/events/:id/clip", (c) =>
    sendMedia(c, `/api/events/${readParam(c, "id", EVENT_ID)}/clip.mp4`),
  );

  app.get("/cameras/:name/latest", (c) =>
    sendImage(c, `/api/${readParam(c, "name", CAMERA_NAME)}/latest.jpg`, "no-store"),
  );

  app.get("/cameras/:name/stills/:time/:size", (c) => {
    const name = readParam(c, "name", CAMERA_NAME);
    const time = readParam(c, "time", TIMESTAMP);
    const size = readParam(c, "size", /^(?:small|full)$/) as keyof typeof STILL_QUERY;
    return sendImage(
      c,
      `/api/${name}/recordings/${time}/snapshot.jpg${STILL_QUERY[size]}`,
      "private, max-age=3600",
    );
  });

  app.get("/cameras/:name/recordings", async (c) => {
    const name = readParam(c, "name", CAMERA_NAME);
    const { after, before } = readQuery(c, recordingsQuery);
    const target = `/api/${name}/recordings?after=${after}&before=${before}`;
    const frigate = requireClient();
    const ranges = await answers.get(target, lifetime(before), async () =>
      joinSegments(await frigate.getJson(target)),
    );
    return c.json({ ranges } satisfies FrigateRecordings);
  });

  app.get("/cameras/:name/days", async (c) => {
    const name = readParam(c, "name", CAMERA_NAME);
    const { timezone } = readQuery(c, daysQuery);
    const target = `/api/${name}/recordings/summary?timezone=${encodeURIComponent(timezone)}`;
    const frigate = requireClient();
    const days = await answers.get(target, FRESH_MS, async () =>
      listRecordedDays(await frigate.getJson(target)),
    );
    return c.json({ days } satisfies FrigateRecordedDays);
  });

  app.get("/cameras/:name/previews", async (c) => {
    const name = readParam(c, "name", CAMERA_NAME);
    const { after, before } = readQuery(c, recordingsQuery);
    const target = `/api/preview/${name}/start/${after}/end/${before}`;
    const frigate = requireClient();
    /** Frigate answers with a 404 when it has none. */
    const ask = (path: string) =>
      frigate.getJson(path).catch((err: unknown) => {
        if (err instanceof HTTPException && err.status === 404) return [];
        throw err;
      });
    const previews = await answers.get(target, lifetime(before), async () => {
      const videos = listVideos(name, await ask(target));
      const from = Math.max(after, videos.at(-1)?.end ?? 0, Date.now() / 1000 - 2 * HOUR_S);
      const frames =
        from < before
          ? listFrames(name, await ask(`/api/preview/${name}/start/${from}/end/${before}/frames`))
          : [];
      return { videos, frames } satisfies FrigatePreviews;
    });
    return c.json(previews);
  });

  app.get("/cameras/:name/previews/:file", async (c) => {
    const name = readParam(c, "name", CAMERA_NAME);
    const file = readParam(c, "file", PREVIEW_FILE);
    const answer = await sendMedia(c, previewTarget(name, file));
    // They never change, so going back and forth should not load them again.
    answer.headers.set("Cache-Control", "private, max-age=86400");
    return answer;
  });

  app.get("/cameras/:name/clip/:start/:end", async (c) => {
    const name = readParam(c, "name", CAMERA_NAME);
    const start = Number(readParam(c, "start", TIMESTAMP));
    const end = Number(readParam(c, "end", TIMESTAMP));
    if (end <= start || end - start > MAX_CLIP_S) {
      throw new HTTPException(400, { message: "ask for up to 10 minutes" });
    }
    return sendMedia(c, `/api/${name}/start/${start}/end/${end}/clip.mp4`);
  });

  app.get("/cameras/:name/live/:path{.+}", (c) => {
    const name = readParam(c, "name", CAMERA_NAME);
    const file = readParam(c, "path", LIVE_FILE);
    const query = new URLSearchParams();
    if (file === "stream.m3u8") {
      query.set("src", name);
    } else {
      const { id = "", n } = c.req.query();
      if (!/^\w{1,64}$/.test(id) || (n !== undefined && !/^\d{1,12}$/.test(n))) {
        throw new HTTPException(400, { message: "invalid stream session" });
      }
      query.set("id", id);
      if (n) query.set("n", n);
    }
    return sendHls(c, "/api/go2rtc/api/", file, `?${query}`);
  });

  const answerOffer = async (c: Context, allowed: (offer: string) => boolean, refusal: string) => {
    const name = readParam(c, "name", CAMERA_NAME);
    const frigate = requireClient();
    const sentJson = /^application\/json\b/i.test(c.req.header("content-type") ?? "");
    const offer = sentJson ? (await readBody(c, offerSchema)).sdp : await c.req.text();
    if (!offer.trim()) throw new HTTPException(400, { message: "the SDP offer is empty" });
    if (!allowed(offer)) throw new HTTPException(403, { message: refusal });

    // Frigate does not accept a POST to /api/go2rtc/api/webrtc, only to this path.
    const sdp = await frigate.getText(`/api/go2rtc/webrtc?src=${name}`, {
      method: "POST",
      headers: { "Content-Type": "application/sdp" },
      body: offer,
      signal: c.req.raw.signal,
    });
    const accept = c.req.header("accept") ?? "";
    const wantsJson =
      /application\/json/i.test(accept) || (sentJson && !/application\/sdp/i.test(accept));
    return wantsJson
      ? c.json({ sdp }, 200, NO_STORE)
      : c.body(sdp, 200, { ...NO_STORE, "Content-Type": "application/sdp" });
  };

  app.post("/cameras/:name/webrtc", bodyLimit({ maxSize: MAX_SDP_BYTES }), (c) =>
    answerOffer(c, (offer) => !offersToSend(offer), "This address is only for watching"),
  );

  // Whoever may see who is at the door may also talk to them.
  app.post("/cameras/:name/talk", bodyLimit({ maxSize: MAX_SDP_BYTES }), (c) => {
    if (readParam(c, "name", CAMERA_NAME) !== doorbell) {
      throw new HTTPException(404, { message: "This camera has no speaker" });
    }
    return answerOffer(c, offersToTalk, "This address is only for talking");
  });

  app.get("/cameras/:name/vod/:path{.+}", (c) => {
    const name = readParam(c, "name", CAMERA_NAME);
    return sendHls(c, `/vod/${name}/`, readParam(c, "path", VOD_FILE));
  });
}
