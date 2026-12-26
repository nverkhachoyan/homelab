import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { ArrClient } from "./arr.js";
import { Decypharr } from "./decypharr.js";
import { Jellyseerr } from "./jellyseerr.js";

const settings = { url: "http://service.test/", apiKey: "key" };

function mockFetch(t: TestContext, respond: (url: string) => Response) {
  const fetch = t.mock.method(globalThis, "fetch", async (input: string | URL | Request) =>
    respond(String(input)),
  );
  return {
    requests: () => fetch.mock.callCount(),
    urls: () => fetch.mock.calls.map((call) => String(call.arguments[0])),
  };
}

test("Jellyseerr parses, shares and caches request counts", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { requests, urls } = mockFetch(t, () =>
    Response.json({ pending: 2, approved: 3, processing: 1, available: 9 }),
  );
  const jellyseerr = new Jellyseerr(settings);
  const [first, second] = await Promise.all([jellyseerr.getStatus(), jellyseerr.getStatus()]);
  assert.deepEqual(first, {
    online: true,
    pendingCount: 2,
    approvedCount: 3,
    processingCount: 1,
    availableCount: 9,
  });
  assert.equal(second, first);
  assert.equal(await jellyseerr.getStatus(), first);
  assert.equal(requests(), 1);
  assert.deepEqual(urls(), ["http://service.test/api/v1/request/count"]);
  t.mock.timers.tick(30_000);
  await jellyseerr.getStatus();
  assert.equal(requests(), 2);
});

test("Jellyseerr reports HTTP errors without caching them", async (t) => {
  const { requests } = mockFetch(t, () => new Response(null, { status: 403 }));
  const jellyseerr = new Jellyseerr(settings);
  const failed = await jellyseerr.getStatus();
  assert.equal(failed.online, false);
  assert.equal(failed.error, "Jellyseerr returned HTTP 403");
  await jellyseerr.getStatus();
  assert.equal(requests(), 2);
});

function mockArr(t: TestContext) {
  const server = { up: true };
  const api = mockFetch(t, (url) => {
    if (!server.up) return new Response(null, { status: 503 });
    if (url.endsWith("/health")) {
      return Response.json([
        { source: "IndexerCheck", type: "error", message: "No indexers" },
        { source: "UpdateCheck", type: "warning", message: "Update available" },
      ]);
    }
    return Response.json({
      totalRecords: 30,
      records: [
        { status: "downloading", trackedDownloadState: "downloading" },
        { trackedDownloadState: "importPending" },
        { trackedDownloadState: "importBlocked" },
        { trackedDownloadStatus: "warning" },
        { trackedDownloadStatus: "error" },
        { status: "warning" },
        { status: "failed" },
        { errorMessage: "Missing files" },
        { errorMessage: "" },
      ],
    });
  });
  return { server, ...api, arr: new ArrClient("Radarr", settings) };
}

test("ArrClient reports health and stuck queue items, and caches them", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { arr, requests } = mockArr(t);
  const [first, second] = await Promise.all([arr.getStatus(), arr.getStatus()]);
  assert.equal(first.name, "Radarr");
  assert.equal(first.online, true);
  assert.equal(first.warnings.length, 2);
  assert.equal(first.queueCount, 30);
  assert.equal(first.stuckCount, 6);
  assert.equal(second, first);
  assert.equal(await arr.getStatus(), first);
  assert.equal(requests(), 2);
  assert.deepEqual(arr.getAlerts(), ["Radarr: No indexers"]);
  t.mock.timers.tick(30_000);
  await arr.getStatus();
  assert.equal(requests(), 4);
});

test("ArrClient reports failures, keeping the last known health errors", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { arr, server, requests } = mockArr(t);
  await arr.getStatus();
  server.up = false;
  t.mock.timers.tick(30_000);
  const failed = await arr.getStatus();
  assert.equal(failed.online, false);
  assert.equal(failed.error, "Radarr returned HTTP 503");
  assert.deepEqual(arr.getAlerts(), ["Radarr: No indexers"]);
  await arr.getStatus();
  assert.equal(requests(), 6);
});

test("Decypharr falls back to the root path when there is no health endpoint", async (t) => {
  const { urls } = mockFetch(
    t,
    (url) => new Response(null, { status: url.endsWith("/health") ? 404 : 200 }),
  );
  const status = await new Decypharr({ url: "http://decypharr.test" }).getStatus();
  assert.deepEqual(status, { online: true, mountOk: null });
  assert.deepEqual(urls(), ["http://decypharr.test/health", "http://decypharr.test/"]);
});

test("Decypharr alerts after two consecutive HTTP failures", async (t) => {
  let up = false;
  mockFetch(t, () => new Response(null, { status: up ? 200 : 502 }));
  const decypharr = new Decypharr({ url: "http://decypharr.test" });
  assert.equal((await decypharr.getStatus()).error, "Decypharr returned HTTP 502");
  assert.deepEqual(decypharr.getAlerts(), []);
  await decypharr.getStatus();
  assert.deepEqual(decypharr.getAlerts(), ["Decypharr is unreachable."]);
  up = true;
  await decypharr.getStatus();
  assert.deepEqual(decypharr.getAlerts(), []);
});

test("Decypharr alerts when the mount cannot be read or is empty", async (t) => {
  mockFetch(t, () => new Response(null, { status: 200 }));
  let state: "error" | "empty" | "ok" = "error";
  const checkMount = t.mock.fn((_path: string) => {
    if (state === "error") throw new Error("Transport endpoint is not connected");
    return state === "empty" ? [] : ["__all__"];
  });
  const decypharr = new Decypharr(
    { url: "http://decypharr.test", mountPath: "/mnt/debrid/rd" },
    checkMount,
  );
  assert.deepEqual(await decypharr.getStatus(), {
    online: true,
    mountOk: false,
    error: "Transport endpoint is not connected",
  });
  assert.deepEqual(decypharr.getAlerts(), ["Decypharr Real-Debrid mount is unavailable."]);
  assert.deepEqual(checkMount.mock.calls[0]?.arguments, ["/mnt/debrid/rd"]);

  state = "empty";
  assert.deepEqual(await decypharr.getStatus(), {
    online: true,
    mountOk: false,
    error: "Mount directory is empty",
  });
  assert.deepEqual(decypharr.getAlerts(), ["Decypharr Real-Debrid mount is unavailable."]);

  state = "ok";
  assert.deepEqual(await decypharr.getStatus(), { online: true, mountOk: true });
  assert.deepEqual(decypharr.getAlerts(), []);
});
