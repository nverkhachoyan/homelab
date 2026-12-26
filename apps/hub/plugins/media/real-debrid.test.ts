import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { RealDebrid } from "./real-debrid.js";

function mockApi(t: TestContext) {
  const api = { up: true };
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    api.up
      ? Response.json({ username: "sam", type: "premium", premium: 172_800 })
      : new Response(null, { status: 401 }),
  );
  return { api, realDebrid: new RealDebrid("token"), requests: () => fetch.mock.callCount() };
}

test("shares and caches account requests", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { realDebrid, requests } = mockApi(t);
  const [first, second] = await Promise.all([realDebrid.getStatus(), realDebrid.getStatus()]);
  assert.equal(first.premiumDaysLeft, 2);
  assert.equal(second, first);
  assert.equal(await realDebrid.getStatus(), first);
  assert.equal(requests(), 1);
  t.mock.timers.tick(60_000);
  await realDebrid.getStatus();
  assert.equal(requests(), 2);
});

test("reports failures without caching them", async (t) => {
  const { api, realDebrid } = mockApi(t);
  api.up = false;
  assert.deepEqual(await realDebrid.getStatus(), { online: false, error: "HTTP 401" });
  api.up = true;
  assert.equal((await realDebrid.getStatus()).online, true);
});
