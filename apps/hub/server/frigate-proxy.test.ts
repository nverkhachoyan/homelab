import assert from "node:assert/strict";
import { once } from "node:events";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { after, before, type TestContext, test } from "node:test";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { parseConfig } from "./config.js";
import { PostgresAuthStore } from "./db/auth-store.js";
import { createTestDb, type TestDbHandle } from "./db/test-db.js";
import { EventBus } from "./events.js";
import type { MqttClient, MqttMessage } from "./mqtt.js";
import { Notifier } from "./notifier.js";
import { PermissionManager } from "./permissions.js";
import { type HostServices, PluginHost } from "./plugin-host.js";
import { derivePushPreviewKey, signPushPreviewToken } from "./push-preview-token.js";
import { createMemoryStore } from "./store.js";
import type { MobilePushRequest, PushPreviewRef } from "./types.js";

interface FrigateCameras {
  cameras: { online: boolean | null }[];
}

interface FrigateRecordedEvent {
  id: string;
  label: string;
  clipUrl: string | null;
}

const BASE = "/api/plugins/frigate";
const EVENT_ID = "1766800000.123456-abc123";
const CLIP = Buffer.from("0123456789");
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0x00]);
const PREVIEW_KEY = derivePushPreviewKey("preview-test-secret");

const PROXY_PATHS = [
  "events",
  `events/${EVENT_ID}`,
  `events/${EVENT_ID}/thumbnail`,
  `events/${EVENT_ID}/snapshot`,
  `events/${EVENT_ID}/clip`,
  "cameras/doorbell/latest",
  "cameras/doorbell/stills/100/small",
  "cameras/doorbell/recordings?after=1&before=2",
  "cameras/doorbell/days?timezone=Europe/Berlin",
  "cameras/doorbell/previews?after=1&before=2",
  "cameras/doorbell/previews/1-2.mp4",
  "cameras/doorbell/clip/1/2",
  "cameras/doorbell/live/stream.m3u8",
  "cameras/doorbell/live/hls/segment.ts?id=abc&n=1",
  "cameras/doorbell/vod/start/1/end/2/master.m3u8",
];

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

interface Upstream {
  url: string;
  requests: IncomingMessage[];
  paths(): string[];
}

async function startFrigate(t: TestContext, handler: Handler): Promise<Upstream> {
  const requests: IncomingMessage[] = [];
  const server = http.createServer((req, res) => {
    requests.push(req);
    handler(req, res);
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    paths: () => requests.map(({ method, url }) => `${method} ${url}`),
  };
}

function json(res: ServerResponse, body: unknown, status = 200): void {
  res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
}

let sharedDb: TestDbHandle;

before(async () => {
  sharedDb = await createTestDb();
});

after(async () => {
  await sharedDb.close();
});

async function startHub(
  settings: Record<string, unknown> = {},
  pushToEligible?: HostServices["pushToEligible"],
) {
  const { hub: config } = parseConfig("apiToken: secret\ndatabase: { url: postgres://unused }");
  const authStore = new PostgresAuthStore(sharedDb.db);
  const events = new EventBus();
  const notifier = new Notifier();
  const handlers: Array<(message: MqttMessage) => void> = [];
  const host = new PluginHost({
    events,
    mqtt: {
      subscribe: (_filter: string, handler: (message: MqttMessage) => void) =>
        void handlers.push(handler),
    } as unknown as MqttClient,
    store: () => createMemoryStore(),
    notify: (request) => notifier.send(request),
    pushToEligible,
  });
  await host.loadAll({ frigate: settings });
  assert.equal(host.plugins[0].error, undefined);
  host.start();
  const permissions = new PermissionManager(["frigate"], []);
  const app = createApp({
    config,
    host,
    notifier,
    events,
    authStore,
    permissions,
    pushPreviewKey: PREVIEW_KEY,
    isMqttConnected: () => null,
    webDir: "/nonexistent",
  });
  const request = (path: string, init: RequestInit = {}) =>
    app.request(`${BASE}/${path}`, {
      ...init,
      headers: { authorization: "Bearer secret", ...init.headers },
    });
  return { app, host, authStore, permissions, request, receive: handlers };
}

test("the proxy routes need a session and access to the plugin", async (t) => {
  const frigate = await startFrigate(t, (_req, res) => json(res, {}));
  const { app, authStore, permissions } = await startHub({ url: frigate.url });
  permissions.updateMemberPermissions({
    ...permissions.getMemberPermissions(),
    plugins: { frigate: "none" },
  });
  const user = await authStore.upsertUserFromOidc({
    sub: "member",
    email: "member@example.com",
    name: "Member",
    role: "member",
  });
  const { token } = await authStore.createSession({
    userId: user.id,
    kind: "bearer",
    ttlMs: 60_000,
  });

  for (const path of ["cameras", ...PROXY_PATHS]) {
    const url = `${BASE}/${path}`;
    assert.equal((await app.request(url)).status, 401, path);
    const denied = await app.request(url, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(denied.status, 403, path);
  }
  assert.equal(frigate.requests.length, 0);
});

test("without a url only the MQTT routes work", async () => {
  const { request, receive } = await startHub();
  for (const path of PROXY_PATHS) {
    const response = await request(path);
    assert.equal(response.status, 503, path);
    assert.match(((await response.json()) as { error: string }).error, /not configured/);
  }
  receive[1]({ topic: "frigate/porch/person/snapshot", payload: JPEG, retained: false });
  assert.equal((await request("activity")).status, 200);
  assert.equal((await request("snapshots/porch/person")).status, 200);
  assert.deepEqual(await (await request("cameras")).json(), {
    configured: false,
    cameras: [
      {
        name: "porch",
        friendlyName: "porch",
        live: false,
        aspectRatio: null,
        streams: [],
        talk: false,
        online: null,
      },
    ],
  });
});

const CONFIG = {
  cameras: {
    garage: { enabled: true, ui: { order: 2 } },
    doorbell: {
      enabled: true,
      friendly_name: "Front Door",
      ui: { order: 1 },
      detect: { width: 640, height: 480 },
      live: { streams: { "Full quality": "doorbell", Low: "doorbell_sub", Gone: "missing" } },
    },
    old: { enabled: false },
  },
  go2rtc: {
    streams: {
      doorbell: ["ffmpeg:http://user:pass@camera", "rtsp://user:pass@camera"],
      doorbell_sub: [],
      garage: "rtsp://user:pass@garage",
    },
  },
};

test("lists the enabled cameras by their friendly names", async (t) => {
  let stats: unknown = { cameras: { doorbell: { camera_fps: 5.1 }, garage: { camera_fps: 0 } } };
  const frigate = await startFrigate(t, (req, res) => {
    if (req.url === "/api/config") json(res, CONFIG);
    else if (stats) json(res, stats);
    else res.writeHead(500).end();
  });
  const { request } = await startHub({
    url: `${frigate.url}/`,
    doorbell: { camera: "doorbell", label: "doorbell" },
  });
  const answer = await (await request("cameras")).text();
  assert.doesNotMatch(answer, /pass|rtsp/);
  assert.deepEqual(JSON.parse(answer), {
    configured: true,
    cameras: [
      {
        name: "doorbell",
        friendlyName: "Front Door",
        live: true,
        aspectRatio: 640 / 480,
        streams: [
          { name: "doorbell", label: "Full quality" },
          { name: "doorbell_sub", label: "Low" },
        ],
        talk: true,
        online: true,
      },
      {
        name: "garage",
        friendlyName: "garage",
        live: true,
        aspectRatio: null,
        streams: [{ name: "garage", label: "Live" }],
        talk: false,
        online: false,
      },
    ],
  });
  assert.deepEqual(frigate.paths().sort(), ["GET /api/config", "GET /api/stats"]);

  stats = undefined;
  const { cameras } = (await (await request("cameras")).json()) as FrigateCameras;
  assert.deepEqual(
    cameras.map(({ online }) => online),
    [null, null],
  );
});

test("answers with one event by its id", async (t) => {
  const frigate = await startFrigate(t, (req, res) =>
    json(
      res,
      req.url?.includes("odd") ? {} : { id: "a1", camera: "c", label: "car", start_time: 1 },
    ),
  );
  const { request } = await startHub({ url: frigate.url });
  const event = (await (await request("events/a1")).json()) as FrigateRecordedEvent;
  assert.deepEqual([event.id, event.label, event.clipUrl], ["a1", "car", null]);
  assert.equal((await request("events/odd")).status, 502);
  assert.deepEqual(frigate.paths(), ["GET /api/events/a1", "GET /api/events/odd"]);
});

test("lists what was recorded, for up to about a day", async (t) => {
  const frigate = await startFrigate(t, (_req, res) =>
    json(res, [
      { start_time: 100, end_time: 109.9 },
      { start_time: 110, end_time: 120 },
      { start_time: 200, end_time: 210 },
    ]),
  );
  const { request } = await startHub({ url: frigate.url });
  const path = "cameras/doorbell/recordings";
  const response = await request(`${path}?after=100&before=300.5`);
  assert.deepEqual(await response.json(), {
    ranges: [
      { start: 100, end: 120, length: 19.9 },
      { start: 200, end: 210, length: 10 },
    ],
  });
  assert.deepEqual(frigate.paths(), ["GET /api/doorbell/recordings?after=100&before=300.5"]);
  for (const query of ["", "?after=1", "?after=5&before=5", "?after=0&before=100000", "?after=x"]) {
    assert.equal((await request(path + query)).status, 400, query);
  }
  assert.equal(frigate.requests.length, 1);
});

test("lists the days with video in the time zone of the viewer", async (t) => {
  const frigate = await startFrigate(t, (_req, res) =>
    json(res, [
      { day: "2026-12-24", events: 2, hours: [{ hour: "08", duration: 90.2, events: 2 }] },
    ]),
  );
  const { request } = await startHub({ url: frigate.url });
  const path = "cameras/doorbell/days";
  const ask = async () => (await request(`${path}?timezone=America/Los_Angeles`)).json();
  const days = { days: [{ day: "2026-12-24", hours: [{ hour: 8, seconds: 90, events: 2 }] }] };
  assert.deepEqual(await Promise.all([ask(), ask()]), [days, days]);
  assert.deepEqual(frigate.paths(), [
    "GET /api/doorbell/recordings/summary?timezone=America%2FLos_Angeles",
  ]);
  for (const query of ["", "?timezone=Mars/Base", "?timezone=a%26b=c"]) {
    assert.equal((await request(path + query)).status, 400, query);
  }
  assert.equal(frigate.requests.length, 1);
});

test("offers previews of hours that are over, and frames of the newest one", async (t) => {
  const now = Math.floor(Date.now() / 1000);
  const video = `${now - 5400}.5-${now - 1800}.25.mp4`;
  const frigate = await startFrigate(t, (req, res) => {
    if (req.url?.endsWith("/frames")) json(res, [`preview_doorbell-${now - 60}.5.webp`]);
    else if (req.url?.startsWith("/api/preview/doorbell/start/1/")) json(res, {}, 404);
    else if (req.url?.startsWith("/api/preview/doorbell/")) {
      const src = `/clips/previews/doorbell/${video}`;
      json(res, [{ src, start: now - 5400.5, end: now - 1800, type: "video/mp4" }]);
    } else serveClip(req, res);
  });
  const { request } = await startHub({ url: frigate.url });
  const path = "cameras/doorbell/previews";
  const recent = await request(`${path}?after=${now - 7000}&before=${now + 1000}`);
  assert.deepEqual(await recent.json(), {
    videos: [{ start: now - 5400.5, end: now - 1800, file: video }],
    frames: [{ time: now - 59.5, file: `${now - 60}.5.webp` }],
  });
  assert.match(frigate.paths()[1], new RegExp(`/start/${now - 1800}/end/${now + 1000}/frames$`));

  const old = await request(`${path}?after=1&before=1000`);
  assert.deepEqual(await old.json(), { videos: [], frames: [] });
  assert.equal(frigate.requests.length, 3);

  const part = await request(`${path}/${video}`, { headers: { range: "bytes=0-3" } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("cache-control"), "private, max-age=86400");
  assert.equal(frigate.requests.at(-1)?.url, `/clips/previews/doorbell/${video}`);
  for (const file of ["..%2Fsecret.mp4", "config.yml", "1-2.mp4%3Fx"]) {
    assert.equal((await request(`${path}/${file}`)).status, 400, file);
  }
});

test("cuts out any stretch of up to ten minutes", async (t) => {
  const frigate = await startFrigate(t, serveClip);
  const { request } = await startHub({ url: frigate.url });
  const clip = await request("cameras/doorbell/clip/100/160");
  assert.equal(clip.status, 200);
  assert.deepEqual(Buffer.from(await clip.arrayBuffer()), CLIP);
  assert.deepEqual(frigate.paths(), ["GET /api/doorbell/start/100/end/160/clip.mp4"]);
  for (const span of ["100/100", "100/701", "x/2"]) {
    assert.equal((await request(`cameras/doorbell/clip/${span}`)).status, 400, span);
  }
});

test("filters and normalizes events", async (t) => {
  const frigate = await startFrigate(t, (_req, res) =>
    json(res, [
      {
        id: EVENT_ID,
        camera: "doorbell",
        label: "person",
        sub_label: ["Alice", 0.92],
        start_time: 1766800000.5,
        end_time: null,
        has_clip: true,
        has_snapshot: false,
        data: { box: [] },
      },
      { id: "../../config", camera: "doorbell", label: "person", start_time: 1 },
    ]),
  );
  const { request } = await startHub({ url: frigate.url });
  const response = await request(
    "events?label=person&camera=doorbell&limit=5&has_clip=true&has_snapshot=0&before=20.5&after=10&x=1",
  );
  assert.deepEqual(await response.json(), {
    events: [
      {
        id: EVENT_ID,
        camera: "doorbell",
        label: "person",
        subLabel: "Alice",
        startTime: "2025-12-27T01:46:40.500Z",
        endTime: null,
        hasClip: true,
        hasSnapshot: false,
        thumbnailUrl: `${BASE}/events/${EVENT_ID}/thumbnail`,
        snapshotUrl: null,
        clipUrl: `${BASE}/events/${EVENT_ID}/clip`,
      },
    ],
  });
  const sent = new URL(frigate.requests[0].url ?? "", frigate.url);
  assert.equal(sent.pathname, "/api/events");
  assert.deepEqual(Object.fromEntries(sent.searchParams), {
    label: "person",
    camera: "doorbell",
    limit: "5",
    has_clip: "1",
    has_snapshot: "0",
    before: "20.5",
    after: "10",
  });

  for (const query of [
    "limit=0",
    "limit=x",
    "camera=a/b",
    "label=a%26b",
    "before=now",
    "has_clip=2",
  ]) {
    assert.equal((await request(`events?${query}`)).status, 400, query);
  }
  assert.equal(frigate.requests.length, 1);
});

test("passes images on as JPEGs", async (t) => {
  const frigate = await startFrigate(t, (_req, res) =>
    res.writeHead(200, { "Content-Type": "text/html", "Set-Cookie": "a=b" }).end(JPEG),
  );
  const { request } = await startHub({ url: frigate.url });
  for (const [path, upstream, cacheControl] of [
    [
      `events/${EVENT_ID}/thumbnail`,
      `/api/events/${EVENT_ID}/thumbnail.jpg`,
      "private, max-age=3600",
    ],
    [
      `events/${EVENT_ID}/snapshot`,
      `/api/events/${EVENT_ID}/snapshot.jpg`,
      "private, max-age=3600",
    ],
    ["cameras/doorbell/latest?t=1", "/api/doorbell/latest.jpg", "no-store"],
    [
      "cameras/doorbell/stills/100.5/small",
      "/api/doorbell/recordings/100.5/snapshot.jpg?height=360",
      "private, max-age=3600",
    ],
    [
      "cameras/doorbell/stills/100/full",
      "/api/doorbell/recordings/100/snapshot.jpg",
      "private, max-age=3600",
    ],
  ]) {
    const response = await request(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/jpeg");
    assert.equal(response.headers.get("cache-control"), cacheControl);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("set-cookie"), null);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), JPEG);
    assert.equal(frigate.requests.at(-1)?.url, upstream);
  }
});

const serveClip: Handler = (req, res) => {
  const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? "");
  const headers = { "Content-Type": "video/mp4", "Accept-Ranges": "bytes" };
  if (!range) {
    res.writeHead(200, { ...headers, "Content-Length": CLIP.length }).end(CLIP);
    return;
  }
  const [start, end] = [Number(range[1]), Number(range[2])];
  if (start >= CLIP.length) {
    res.writeHead(416, { "Content-Range": `bytes */${CLIP.length}` }).end();
    return;
  }
  const part = CLIP.subarray(start, end + 1);
  res
    .writeHead(206, {
      ...headers,
      "Content-Length": part.length,
      "Content-Range": `bytes ${start}-${end}/${CLIP.length}`,
    })
    .end(part);
};

test("passes ranges of clips through a real connection", async (t) => {
  const frigate = await startFrigate(t, serveClip);
  const { app } = await startHub({ url: frigate.url });
  const hub = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
  await once(hub, "listening");
  t.after(() => hub.close());
  const { port } = hub.address() as AddressInfo;
  const get = (headers: Record<string, string>, method = "GET") =>
    fetch(`http://127.0.0.1:${port}${BASE}/events/${EVENT_ID}/clip`, {
      method,
      headers: { authorization: "Bearer secret", ...headers },
    });

  const part = await get({ range: "bytes=2-5" });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), "bytes 2-5/10");
  assert.equal(part.headers.get("accept-ranges"), "bytes");
  assert.equal(part.headers.get("content-length"), "4");
  assert.equal(part.headers.get("content-type"), "video/mp4");
  assert.equal(await part.text(), "2345");
  assert.equal(frigate.requests[0].headers.range, "bytes=2-5");
  assert.equal(frigate.requests[0].headers.authorization, undefined);

  const whole = await get({});
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get("content-length"), "10");
  assert.equal(await whole.text(), CLIP.toString());

  const head = await get({}, "HEAD");
  assert.equal(head.headers.get("content-length"), "10");
  assert.equal(await head.text(), "");

  assert.equal((await get({ range: "bytes=50-60" })).status, 416);
});

test("stops the download when the viewer leaves, and survives Frigate leaving", async (t) => {
  let onClose = () => {};
  const closed = new Promise<void>((resolve) => {
    onClose = resolve;
  });
  const frigate = await startFrigate(t, (req, res) => {
    res.writeHead(200, { "Content-Type": "video/mp4" });
    res.write("start");
    if (req.url?.includes("broken")) setTimeout(() => res.destroy(), 20);
    else res.on("close", onClose);
  });
  const { app } = await startHub({ url: frigate.url });
  const hub = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
  await once(hub, "listening");
  t.after(() => hub.close());
  const { port } = hub.address() as AddressInfo;
  const get = (id: string, signal?: AbortSignal) =>
    fetch(`http://127.0.0.1:${port}${BASE}/events/${id}/clip`, {
      headers: { authorization: "Bearer secret" },
      signal,
    });

  const viewer = new AbortController();
  const response = await get("endless", viewer.signal);
  await response.body?.getReader().read();
  viewer.abort();
  await closed;

  await assert.rejects(get("broken").then((broken) => broken.text()));
  assert.equal((await get("..")).status, 404);
});

test("keeps live playlists and segments behind the hub", async (t) => {
  const frigate = await startFrigate(t, (req, res) => {
    const url = req.url ?? "";
    if (url.startsWith("/api/go2rtc/api/stream.m3u8")) {
      res.end("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=192000\nhls/playlist.m3u8?id=abc");
    } else if (url.startsWith("/api/go2rtc/api/hls/playlist.m3u8")) {
      res.end(
        '#EXTM3U\n#EXT-X-MAP:URI="/api/go2rtc/api/hls/init.mp4?id=abc"\n#EXTINF:0.5,\nsegment.m4s?id=abc&n=7',
      );
    } else {
      res.writeHead(200, { "Content-Type": "video/iso.segment" }).end(url);
    }
  });
  const { request } = await startHub({ url: frigate.url });
  const follow = async (from: string, uri: string) => {
    const next = new URL(uri, `http://hub${from}`);
    assert.ok(next.pathname.startsWith(`${BASE}/cameras/doorbell/live/`), next.pathname);
    const path = next.pathname + next.search;
    const response = await request(path.slice(BASE.length + 1));
    assert.equal(response.status, 200);
    return { path, response, body: await response.text() };
  };

  const main = await follow(`${BASE}/cameras/doorbell/live/`, "stream.m3u8");
  assert.equal(main.response.headers.get("content-type"), "application/vnd.apple.mpegurl");
  assert.equal(main.response.headers.get("cache-control"), "no-store");
  const media = await follow(main.path, main.body.split("\n")[2]);
  const init = /URI="([^"]+)"/.exec(media.body)?.[1] ?? "";
  assert.equal((await follow(media.path, init)).body, "/api/go2rtc/api/hls/init.mp4?id=abc");
  const segment = await follow(media.path, media.body.split("\n")[3]);
  assert.equal(segment.body, "/api/go2rtc/api/hls/segment.m4s?id=abc&n=7");
  assert.equal(segment.response.headers.get("content-type"), "video/iso.segment");
  assert.equal(frigate.requests[0].url, "/api/go2rtc/api/stream.m3u8?src=doorbell");
});

test("keeps recordings behind the hub, with ranges", async (t) => {
  const frigate = await startFrigate(t, (req, res) => {
    const folder = "/vod/doorbell/start/100/end/200";
    if (req.url === `${folder}/master.m3u8`) res.end(`#EXTM3U\n${folder}/index-v1.m3u8`);
    else if (req.url === `${folder}/index-v1.m3u8`) res.end("#EXTM3U\n/vod/garage/secret.m4s");
    else serveClip(req, res);
  });
  const { request } = await startHub({ url: frigate.url });
  const folder = "cameras/doorbell/vod/start/100/end/200";
  const master = await request(`${folder}/master.m3u8`);
  assert.equal(await master.text(), "#EXTM3U\nindex-v1.m3u8");
  assert.equal((await request(`${folder}/index-v1.m3u8`)).status, 502);

  const segment = await request(`${folder}/seg-1-v1.m4s`, { headers: { range: "bytes=0-3" } });
  assert.equal(segment.status, 206);
  assert.equal(segment.headers.get("content-range"), "bytes 0-3/10");
  assert.equal(await segment.text(), "0123");
});

test("signs in on demand, once for simultaneous requests, and again when the session ends", async (t) => {
  let session = 0;
  const bodies: string[] = [];
  const frigate = await startFrigate(t, (req, res) => {
    if (req.url === "/api/login") {
      req.on("data", (chunk) => bodies.push(String(chunk)));
      req.on("end", () => {
        session += 1;
        res.writeHead(200, { "Set-Cookie": `frigate_token=jwt${session}; HttpOnly; Path=/` }).end();
      });
    } else if (session > 0 && req.headers.cookie === `frigate_token=jwt${session}`) {
      res.end(JPEG);
    } else {
      res.writeHead(401).end();
    }
  });
  const { request } = await startHub({ url: frigate.url, username: "hub", password: "pw" });
  const latest = async () => (await request("cameras/doorbell/latest")).status;

  assert.deepEqual(await Promise.all([latest(), latest(), latest()]), [200, 200, 200]);
  assert.deepEqual(
    bodies.map((body) => JSON.parse(body)),
    [{ user: "hub", password: "pw" }],
  );

  session = 5;
  assert.equal(await latest(), 200);
  assert.equal(await latest(), 200);
  assert.equal(bodies.length, 2);
});

test("gives up after one more sign-in and never answers 401 itself", async (t) => {
  const frigate = await startFrigate(t, (req, res) => {
    if (req.url === "/api/login") res.writeHead(200, { "Set-Cookie": "frigate_token=x" }).end();
    else res.writeHead(401).end();
  });
  const { request } = await startHub({ url: frigate.url, username: "hub", password: "pw" });
  assert.equal((await request("cameras/doorbell/latest")).status, 502);
  assert.deepEqual(frigate.paths(), [
    "GET /api/doorbell/latest.jpg",
    "POST /api/login",
    "GET /api/doorbell/latest.jpg",
  ]);

  const rejecting = await startFrigate(t, (_req, res) => res.writeHead(401).end());
  const locked = await startHub({ url: rejecting.url, username: "hub", password: "wrong" });
  const response = await locked.request("events");
  assert.equal(response.status, 502);
  assert.match(((await response.json()) as { error: string }).error, /rejected the hub's sign-in/);
});

test("rejects ids, names and paths that could reach something else", async (t) => {
  const frigate = await startFrigate(t, (_req, res) => json(res, {}));
  const { request } = await startHub({ url: frigate.url });
  for (const path of [
    "events/..%2f..%2fconfig/thumbnail",
    "events/%252e%252e/clip",
    "events/a..b/clip",
    "events/a%5Cb/snapshot",
    "events/a%3Fb/snapshot",
    "events/a%0d%0ab/clip",
    "cameras/..%2fconfig/latest",
    "cameras/a.b/latest",
    "cameras/http%3A%2F%2Fevil/live/stream.m3u8",
    "cameras/doorbell/live/..%2fstreams",
    "cameras/doorbell/live/config.m3u8",
    "cameras/doorbell/live/hls/segment.ts",
    "cameras/doorbell/live/hls/segment.ts?id=a%26src%3Db",
    "cameras/doorbell/vod/..%2fgarage/start/1/end/2/master.m3u8",
    "cameras/doorbell/vod/start/1/end/2/%252e%252e/master.m3u8",
    "cameras/doorbell/vod/start/1/end/2/a%5Cb.m3u8",
    "cameras/doorbell/vod/start/x/end/2/master.m3u8",
    "cameras/doorbell/stills/now/small",
    "cameras/doorbell/stills/100/huge",
    "cameras/a.b/stills/100/small",
  ]) {
    assert.equal((await request(path)).status, 400, path);
  }
  assert.equal(frigate.requests.length, 0);
});

test("turns Frigate's failures into JSON errors without affecting other routes", async (t) => {
  let status = 500;
  const frigate = await startFrigate(t, (_req, res) => res.writeHead(status).end("<html>"));
  const { request } = await startHub({ url: frigate.url });
  for (const [upstream, expected] of [
    [500, 502],
    [504, 504],
    [404, 404],
    [403, 502],
    [302, 502],
    [200, 502],
  ]) {
    status = upstream;
    const response = await request("events");
    assert.equal(response.status, expected, String(upstream));
    assert.equal(typeof ((await response.json()) as { error: string }).error, "string");
  }

  const offline = await startHub({ url: "http://127.0.0.1:1" });
  assert.equal((await offline.request("cameras/doorbell/latest")).status, 502);
  assert.equal((await offline.request("activity")).status, 200);
});

test("rejects incomplete sign-in settings", async () => {
  await assert.rejects(startHub({ url: "http://frigate", username: "hub" }), /set together/);
  await assert.rejects(startHub({ url: "ftp://frigate" }));
});

const OFFER = "v=0\r\no=- 1 1 IN IP4 0.0.0.0\r\n";
const ANSWER = "v=0\r\no=- 2 2 IN IP4 0.0.0.0\r\n";
const WEBRTC = "cameras/doorbell/webrtc";

async function startSignaling(t: TestContext) {
  const offers: string[] = [];
  const frigate = await startFrigate(t, (req, res) => {
    void text(req).then((body) => {
      offers.push(body);
      res.writeHead(201, { "Content-Type": "application/sdp" }).end(ANSWER);
    });
  });
  return { frigate, offers };
}

test("viewing access is enough for WebRTC signaling, and for no other POST", async (t) => {
  const { frigate, offers } = await startSignaling(t);
  const { app, authStore, permissions, request } = await startHub({ url: frigate.url });
  const user = await authStore.upsertUserFromOidc({ sub: "m", name: "Member", role: "member" });
  const { token } = await authStore.createSession({
    userId: user.id,
    kind: "bearer",
    ttlMs: 60_000,
  });
  const send = (path: string, headers: Record<string, string> = {}, method = "POST") =>
    app.request(`${BASE}/${path}`, {
      method,
      headers: { "content-type": "application/sdp", ...headers },
      body: OFFER,
    });
  const member = { authorization: `Bearer ${token}` };

  // Built-in Default role starts empty so members cannot view cameras until granted.
  assert.equal(permissions.getMemberPermissions().plugins.frigate, "none");
  assert.equal((await send(WEBRTC, member)).status, 403);

  permissions.updateMemberPermissions({
    ...permissions.getMemberPermissions(),
    plugins: { frigate: "read" },
  });
  assert.equal((await send(WEBRTC)).status, 401);
  assert.equal((await send(WEBRTC, member)).status, 200);
  assert.equal((await request(WEBRTC, { method: "POST", body: OFFER })).status, 200);
  assert.equal(offers.length, 2);

  for (const path of ["cameras", `${WEBRTC}/`, `${WEBRTC}/x`, `x/${WEBRTC}`, "events"]) {
    assert.equal((await send(path, member)).status, 403, path);
  }
  for (const method of ["PUT", "PATCH", "DELETE"]) {
    assert.equal((await send(WEBRTC, member, method)).status, 403, method);
  }

  permissions.updateMemberPermissions({
    ...permissions.getMemberPermissions(),
    plugins: { frigate: "none" },
  });
  assert.equal((await send(WEBRTC, member)).status, 403);
  assert.equal(offers.length, 2);
});

const RECEIVES = `${OFFER}m=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=recvonly\r\n`;
const SENDS = `v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\n`;
const TALK = "cameras/doorbell/talk";
const DOORBELL = { camera: "doorbell", label: "doorbell" };

test("people who may watch may talk, but only at its own address", async (t) => {
  const { frigate, offers } = await startSignaling(t);
  const { app, authStore, permissions, request } = await startHub({
    url: frigate.url,
    doorbell: DOORBELL,
  });
  const user = await authStore.upsertUserFromOidc({ sub: "m", name: "Member", role: "member" });
  const { token } = await authStore.createSession({
    userId: user.id,
    kind: "bearer",
    ttlMs: 60_000,
  });
  const asMember = (path: string, body: string, type = "application/sdp") =>
    app.request(`${BASE}/${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": type },
      body,
    });
  const allow = (level: "none" | "read" | "control") =>
    permissions.updateMemberPermissions({
      ...permissions.getMemberPermissions(),
      plugins: { frigate: level },
    });

  allow("read");
  assert.equal((await asMember(WEBRTC, SENDS)).status, 403);
  assert.equal(
    (await asMember(WEBRTC, JSON.stringify({ sdp: SENDS }), "application/json")).status,
    403,
  );
  assert.equal((await asMember("cameras/doorbell_sub/webrtc", SENDS)).status, 403);
  assert.equal(offers.length, 0);
  assert.equal((await asMember(WEBRTC, RECEIVES)).status, 200);

  allow("none");
  assert.equal((await asMember(TALK, SENDS)).status, 403);
  assert.deepEqual(offers, [RECEIVES]);

  allow("read");
  assert.equal((await asMember(TALK, SENDS)).status, 200);
  assert.equal((await request(TALK, { method: "POST", body: SENDS })).status, 200);
  assert.equal((await app.request(`${BASE}/${TALK}`, { method: "POST", body: SENDS })).status, 401);
  assert.deepEqual(offers, [RECEIVES, SENDS, SENDS]);
  assert.equal(frigate.paths().at(-1), "POST /api/go2rtc/webrtc?src=doorbell");

  // Not even someone who may talk can do it by watching.
  assert.equal((await asMember(WEBRTC, SENDS)).status, 403);
  assert.equal((await request(WEBRTC, { method: "POST", body: SENDS })).status, 403);
  assert.equal((await asMember(TALK, RECEIVES)).status, 403);
  assert.equal((await asMember("cameras/garage/talk", SENDS)).status, 404);
  assert.equal(offers.length, 3);
});

test("without a doorbell there is nothing to talk through", async (t) => {
  const { frigate, offers } = await startSignaling(t);
  const { request } = await startHub({ url: frigate.url });
  assert.equal((await request(TALK, { method: "POST", body: SENDS })).status, 404);
  assert.equal(offers.length, 0);
});

test("exchanges SDP as text or JSON", async (t) => {
  const { frigate, offers } = await startSignaling(t);
  const { request } = await startHub({ url: frigate.url });
  const send = (type: string, body: string, accept?: string) =>
    request(WEBRTC, {
      method: "POST",
      headers: { "content-type": type, ...(accept ? { accept } : {}) },
      body,
    });
  const asJson = JSON.stringify({ type: "offer", sdp: OFFER });

  for (const response of [
    await send("application/sdp", OFFER),
    await send("text/plain", OFFER, "*/*"),
    await send("application/json", asJson, "application/sdp"),
  ]) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/sdp");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(await response.text(), ANSWER);
  }
  for (const response of [
    await send("application/json", asJson),
    await send("application/sdp", OFFER, "application/json"),
  ]) {
    assert.deepEqual(await response.json(), { sdp: ANSWER });
  }
  assert.deepEqual(offers, Array(5).fill(OFFER));
  assert.equal(frigate.paths()[0], "POST /api/go2rtc/webrtc?src=doorbell");
  assert.equal(frigate.requests[0].headers["content-type"], "application/sdp");
});

test("repeats the offer after signing in to Frigate", async (t) => {
  const offers: string[] = [];
  const frigate = await startFrigate(t, (req, res) => {
    void text(req).then((body) => {
      if (req.url === "/api/login") {
        res.writeHead(200, { "Set-Cookie": "frigate_token=x" }).end();
      } else if (req.headers.cookie === "frigate_token=x") {
        offers.push(body);
        res.writeHead(200).end(ANSWER);
      } else {
        res.writeHead(401).end();
      }
    });
  });
  const { request } = await startHub({ url: frigate.url, username: "hub", password: "pw" });
  const response = await request(WEBRTC, { method: "POST", body: OFFER });
  assert.equal(await response.text(), ANSWER);
  assert.deepEqual(offers, [OFFER]);
});

test("rejects bad WebRTC offers before they reach Frigate", async (t) => {
  const { frigate } = await startSignaling(t);
  const { request } = await startHub({ url: frigate.url });
  const status = async (path: string, body: string, type = "application/sdp") =>
    (await request(path, { method: "POST", headers: { "content-type": type }, body })).status;

  assert.equal(await status("cameras/a%20b/webrtc", OFFER), 400);
  assert.equal(await status(`cameras/${"a".repeat(65)}/webrtc`, OFFER), 400);
  assert.equal(await status(WEBRTC, " \r\n"), 400);
  assert.equal(await status(WEBRTC, JSON.stringify({ sdp: "" }), "application/json"), 400);
  assert.equal(await status(WEBRTC, "{}", "application/json"), 400);
  assert.equal(await status(WEBRTC, "not json", "application/json"), 400);
  assert.equal(await status(WEBRTC, "x".repeat(64 * 1024 + 1)), 413);
  assert.equal(frigate.requests.length, 0);

  const unconfigured = await startHub();
  const response = await unconfigured.request(WEBRTC, { method: "POST", body: OFFER });
  assert.equal(response.status, 503);
});

test("Frigate events reach the phones of users who may see the cameras", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pushed: Array<[string, MobilePushRequest]> = [];
  const { host, receive } = await startHub(
    { doorbell: { camera: "doorbell", label: "doorbell" }, url: "http://127.0.0.1:1" },
    async (pluginId, request) => void pushed.push([pluginId, request]),
  );
  const send = (type: string, after: Record<string, unknown>) => {
    const payload = Buffer.from(JSON.stringify({ type, after }));
    receive[0]({ topic: "frigate/events", payload, retained: false });
  };
  const porch = { camera: "porch", label: "person" };
  const expected = (eventId: string) => [
    "frigate",
    {
      alert: "people",
      title: "Person detected",
      body: "Seen on porch",
      data: { url: "/cameras", camera: "porch", label: "person", eventId },
      preview: { eventId, camera: "porch", label: "person" },
    },
  ];

  send("new", { ...porch, id: EVENT_ID, has_snapshot: true });
  assert.deepEqual(pushed, [expected(EVENT_ID)]);

  send("new", { ...porch, id: "later" });
  assert.equal(pushed.length, 1);
  send("update", { ...porch, id: "later", has_snapshot: true });
  assert.deepEqual(pushed[1], expected("later"));

  send("new", { ...porch, id: "never" });
  await host.stop();
  t.mock.timers.tick(60_000);
  assert.equal(pushed.length, 2);
});

/** A hub, and a way to ask it for preview images the way a signed link in a push does. */
async function startPreviews(settings: Record<string, unknown> = {}) {
  const hub = await startHub(settings);
  const user = await hub.authStore.upsertUserFromOidc({
    sub: "previewer",
    name: "Previewer",
    role: "admin",
  });
  const preview = async (ref: PushPreviewRef) => {
    const token = signPushPreviewToken({ plugin: "frigate", userId: user.id, ...ref }, PREVIEW_KEY);
    const response = await hub.app.request(`/api/push-preview/frigate/snapshot?token=${token}`);
    const image = response.status === 200 ? Buffer.from(await response.arrayBuffer()) : null;
    return { status: response.status, image };
  };
  const snapshot = (camera: string, label: string, payload: Buffer) =>
    hub.receive[1]({ topic: `frigate/${camera}/${label}/snapshot`, payload, retained: false });
  return { preview, snapshot };
}

const REF = { eventId: EVENT_ID, camera: "porch", label: "person" };
const LARGE = "height=720&quality=80";
const SMALL = "height=480&quality=70";
const EVENT_LARGE = `GET /api/events/${EVENT_ID}/snapshot.jpg?${LARGE}`;
const EVENT_SMALL = `GET /api/events/${EVENT_ID}/snapshot.jpg?${SMALL}`;
const LATEST_LARGE = `GET /api/porch/latest.jpg?${LARGE}`;
const LATEST_SMALL = `GET /api/porch/latest.jpg?${SMALL}`;

const jpegOf = (length: number, fill = 1) => {
  const image = Buffer.alloc(length, fill);
  JPEG.copy(image);
  return image;
};
const OVERSIZED = jpegOf(1_000_001);

test("previews show the event's own snapshot", async (t) => {
  const largest = jpegOf(1_000_000);
  const frigate = await startFrigate(t, (_req, res) => res.end(largest));
  const { preview } = await startPreviews({ url: frigate.url });
  const { status, image } = await preview(REF);
  assert.equal(status, 200);
  // Not deepEqual: Node takes minutes to describe how buffers this large differ.
  assert.ok(image?.equals(largest));
  assert.deepEqual(frigate.paths(), [EVENT_LARGE]);
});

test("previews ask for a smaller picture when one is too large", async (t) => {
  /** Without a length up front, the size is only known once too much has arrived. */
  let chunked = false;
  const frigate = await startFrigate(t, (req, res) => {
    if (req.url?.includes(SMALL)) {
      res.end(JPEG);
      return;
    }
    if (chunked) res.write(OVERSIZED.subarray(0, 10));
    res.end(chunked ? OVERSIZED.subarray(10) : OVERSIZED);
  });
  const { preview } = await startPreviews({ url: frigate.url });
  for (chunked of [false, true]) {
    const { status, image } = await preview(REF);
    assert.equal(status, 200);
    assert.ok(image?.equals(JPEG));
  }
  assert.deepEqual(frigate.paths(), [EVENT_LARGE, EVENT_SMALL, EVENT_LARGE, EVENT_SMALL]);
});

test("previews refuse pictures that stay too large, from anywhere", async (t) => {
  const frigate = await startFrigate(t, (_req, res) => res.end(OVERSIZED));
  const { preview, snapshot } = await startPreviews({ url: frigate.url });
  snapshot("porch", "person", OVERSIZED);
  assert.equal((await preview(REF)).status, 404);
  assert.deepEqual(frigate.paths(), [EVENT_LARGE, EVENT_SMALL, LATEST_LARGE, LATEST_SMALL]);
});

test("previews fall back to what the camera sees now", async (t) => {
  let event = "missing";
  const frigate = await startFrigate(t, (req, res) => {
    if (!req.url?.startsWith("/api/events/")) res.end(JPEG);
    else if (event === "missing") res.writeHead(404).end();
    else if (event === "not a JPEG") res.end("<html>");
    else {
      res.writeHead(200, { "Content-Length": 100 });
      res.write(JPEG, () => res.destroy());
    }
  });
  const { preview } = await startPreviews({ url: frigate.url });
  for (event of ["missing", "not a JPEG", "cut off"]) {
    assert.deepEqual(await preview(REF), { status: 200, image: JPEG }, event);
    assert.deepEqual(frigate.paths().splice(-2), [EVENT_LARGE, LATEST_LARGE], event);
  }
});

test("previews only ask Frigate for well-formed events and cameras", async (t) => {
  const frigate = await startFrigate(t, (_req, res) => res.end(JPEG));
  const { preview } = await startPreviews({ url: frigate.url });
  assert.equal((await preview({ eventId: "a/../config", camera: "porch" })).status, 200);
  assert.equal((await preview({ eventId: "a..b", camera: "../config" })).status, 404);
  assert.equal((await preview({})).status, 404);
  assert.deepEqual(frigate.paths(), [LATEST_LARGE]);
});

test("previews fall back to MQTT snapshots when Frigate cannot be asked", async (t) => {
  const failing = await startFrigate(t, (_req, res) => res.writeHead(500).end());
  for (const settings of [{ url: failing.url }, { url: "http://127.0.0.1:1" }, {}]) {
    const { preview, snapshot } = await startPreviews(settings);
    assert.equal((await preview(REF)).status, 404);
    snapshot("porch", "car", jpegOf(10, 2));
    assert.deepEqual(await preview(REF), { status: 200, image: jpegOf(10, 2) });
    snapshot("porch", "person", jpegOf(10, 3));
    snapshot("porch", "dog", jpegOf(10, 4));
    assert.deepEqual(await preview(REF), { status: 200, image: jpegOf(10, 3) });
    assert.equal((await preview({ ...REF, camera: "garage" })).status, 404);
    snapshot("garage", "person", Buffer.from("<html>"));
    assert.equal((await preview({ ...REF, camera: "garage" })).status, 404);
  }
});
