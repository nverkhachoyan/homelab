import type { IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { readBody, z } from "../../server/sdk.js";
import type { FrigateFeed } from "./activity.js";
import type { FrigateClient } from "./client.js";
import {
  CAMERA_NAME,
  EVENT_ID,
  listConfiguredCameras,
  listSeenCameras,
  normalizeEvents,
} from "./normalize.js";
import { rewritePlaylist } from "./playlist.js";
import type { FrigateCameras, FrigateRecordedEvents } from "./types.js";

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

/** Offering to watch a camera changes nothing. */
export const WEBRTC_ROUTE = /^\/cameras\/[^/]+\/webrtc$/;

const flag = z.enum(["0", "1", "true", "false"]).transform((v) => (/1|true/.test(v) ? "1" : "0"));
const timestamp = z.string().regex(/^\d{1,12}(\.\d{1,9})?$/);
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

export function addFrigateRoutes(app: Hono, feed: FrigateFeed, client?: FrigateClient): void {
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
    const cameras = client
      ? listConfiguredCameras(await client.getJson("/api/config", c.req.raw.signal))
      : listSeenCameras(feed.getActivity());
    return c.json({ configured: Boolean(client), cameras } satisfies FrigateCameras);
  });

  app.get("/events", async (c) => {
    const query = eventsQuery.safeParse(c.req.query());
    if (!query.success) throw new HTTPException(400, { message: z.prettifyError(query.error) });
    const params = new URLSearchParams(
      Object.entries(query.data).filter((entry): entry is [string, string] => Boolean(entry[1])),
    );
    const rows = await requireClient().getJson(`/api/events?${params}`, c.req.raw.signal);
    return c.json({ events: normalizeEvents(rows) } satisfies FrigateRecordedEvents);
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

  app.post("/cameras/:name/webrtc", bodyLimit({ maxSize: MAX_SDP_BYTES }), async (c) => {
    const name = readParam(c, "name", CAMERA_NAME);
    const frigate = requireClient();
    const sentJson = /^application\/json\b/i.test(c.req.header("content-type") ?? "");
    const offer = sentJson ? (await readBody(c, offerSchema)).sdp : await c.req.text();
    if (!offer.trim()) throw new HTTPException(400, { message: "the SDP offer is empty" });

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
  });

  app.get("/cameras/:name/vod/:path{.+}", (c) => {
    const name = readParam(c, "name", CAMERA_NAME);
    return sendHls(c, `/vod/${name}/`, readParam(c, "path", VOD_FILE));
  });
}
