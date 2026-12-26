import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { Jellyfin, parseSession } from "./jellyfin.js";

test("describes what is playing", () => {
  const session = parseSession({
    Id: "1",
    UserName: "sam",
    NowPlayingItem: {
      Name: "Pilot",
      SeriesName: "Show",
      ParentIndexNumber: 1,
      IndexNumber: 2,
      RunTimeTicks: 200,
    },
    PlayState: { PlayMethod: "Transcode", PositionTicks: 50 },
  });
  assert.equal(session?.title, "Show");
  assert.equal(session?.subtitle, "S01E02 · Pilot");
  assert.equal(session?.progressPercent, 25);
  assert.equal(session?.isPaused, false);
});

test("ignores idle sessions and tolerates missing details", () => {
  assert.equal(parseSession({ Id: "1" }), null);
  assert.equal(parseSession({ NowPlayingItem: { Name: "Film" } })?.progressPercent, 0);
});

function mockServer(t: TestContext) {
  const server = { up: true };
  const fetch = t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    if (!server.up) return new Response(null, { status: 503 });
    return Response.json(String(input).endsWith("/Sessions") ? [] : { MovieCount: 3 });
  });
  const jellyfin = new Jellyfin({ url: "http://jellyfin.test", apiKey: "key" });
  return { server, jellyfin, requests: () => fetch.mock.callCount() };
}

test("shares and caches status requests", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { jellyfin, requests } = mockServer(t);
  const [first, second] = await Promise.all([jellyfin.getStatus(), jellyfin.getStatus()]);
  assert.equal(first.movieCount, 3);
  assert.equal(second, first);
  assert.equal(await jellyfin.getStatus(), first);
  assert.equal(requests(), 2);
  t.mock.timers.tick(10_000);
  await jellyfin.getStatus();
  assert.equal(requests(), 4);
});

test("reports failures without caching them", async (t) => {
  const { server, jellyfin } = mockServer(t);
  server.up = false;
  const failed = await jellyfin.getStatus();
  assert.equal(failed.online, false);
  assert.equal(failed.error, "Jellyfin returned HTTP 503");
  server.up = true;
  assert.equal((await jellyfin.getStatus()).online, true);
});
