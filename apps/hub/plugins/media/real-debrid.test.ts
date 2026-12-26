import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { RealDebrid } from "./real-debrid.js";

function mockApi(t: TestContext) {
  const api = { up: true, premium: 172_800 };
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    api.up
      ? Response.json({ username: "sam", type: "premium", premium: api.premium })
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

test("alerts on an expiring or expired premium and on being unreachable", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { api, realDebrid } = mockApi(t);
  const alertsAfterCheck = async (days: number) => {
    api.premium = days * 86_400;
    t.mock.timers.tick(60_000);
    await realDebrid.getStatus();
    return realDebrid.getAlerts();
  };
  assert.deepEqual(realDebrid.getAlerts(), []);
  assert.deepEqual(await alertsAfterCheck(7), []);
  assert.deepEqual(await alertsAfterCheck(6), ["Real-Debrid premium expires in 6 days."]);
  assert.deepEqual(await alertsAfterCheck(1), ["Real-Debrid premium expires in 1 day."]);
  assert.deepEqual(await alertsAfterCheck(0), ["Real-Debrid premium has expired."]);
  assert.deepEqual(realDebrid.getAlerts(0), ["Real-Debrid premium has expired."]);
  api.up = false;
  assert.deepEqual(await alertsAfterCheck(30), []);
  assert.deepEqual(await alertsAfterCheck(30), ["Real-Debrid is unreachable."]);
  api.up = true;
  assert.deepEqual(await alertsAfterCheck(30), []);
});
