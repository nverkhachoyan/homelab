import assert from "node:assert/strict";
import { test } from "node:test";
import { type HealthResponse, parseHealth, RouterHealth } from "./health.js";

const wan = {
  subsystem: "wan",
  num_sta: 39,
  isp_name: "Example ISP",
  "rx_bytes-r": 1_000_000,
  "tx_bytes-r": 50_000,
  gw_name: "Router",
  "gw_system-stats": { cpu: "41.3", mem: "52.7", uptime: "19004" },
};
const internet = {
  subsystem: "www",
  status: "ok",
  latency: 10,
  uptime: 18_869,
  xput_down: 1143,
  xput_up: 41,
  speedtest_lastrun: 1_700_000_000,
};

test("summarizes router health", () => {
  const status = parseHealth({
    data: [wan, internet, { subsystem: "wlan", num_user: 30 }, { subsystem: "lan", num_user: 9 }],
  });
  assert.equal(status.internetUp, true);
  assert.equal(status.downloadBps, 8_000_000);
  assert.deepEqual([status.wifiClients, status.wiredClients, status.totalClients], [30, 9, 39]);
  assert.equal(status.router?.cpuPercent, 41.3);
  assert.equal(status.speedtest?.downloadMbps, 1143);
});

test("reports an outage and tolerates missing values", () => {
  const status = parseHealth({
    data: [{ subsystem: "wan" }, { subsystem: "www", status: "error" }],
  });
  assert.equal(status.internetUp, false);
  assert.equal(status.latencyMs, null);
  assert.equal(status.speedtest, null);
});

test("rejects unexpected responses", () => {
  assert.throws(() => parseHealth({}), /unexpected response/);
});

const settings = {
  url: "https://router.test",
  apiKey: "key",
  site: "default",
  certificateName: "unifi.local",
};
const log = { debug() {}, info() {}, warn() {}, error() {} };

function fakeRouter() {
  const router = { up: true, internet: "ok", requests: 0 };
  const health = new RouterHealth(settings, log, async (): Promise<HealthResponse> => {
    router.requests++;
    if (!router.up) throw new Error("timed out");
    return { data: [wan, { ...internet, status: router.internet }] };
  });
  return { router, health };
}

test("shares one router request between polls and status requests", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { router, health } = fakeRouter();
  await Promise.all([health.poll(), health.getStatus(), health.getStatus()]);
  await health.getStatus();
  assert.equal(router.requests, 1);
  t.mock.timers.tick(10_000);
  await health.poll();
  assert.equal(router.requests, 2);
});

test("alerts on outages and clears them on recovery", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { router, health } = fakeRouter();
  const poll = () => {
    t.mock.timers.tick(30_000);
    return health.poll();
  };
  assert.deepEqual(health.getAlerts(), []);
  await poll();
  assert.deepEqual(health.getAlerts(), []);

  router.internet = "error";
  await poll();
  assert.deepEqual(health.getAlerts(), ["The internet connection is down."]);

  router.up = false;
  assert.deepEqual(await poll(), { online: false, error: "timed out" });
  assert.deepEqual(health.getAlerts(), ["The UniFi router is unreachable."]);

  router.up = true;
  router.internet = "ok";
  await health.getStatus();
  assert.deepEqual(health.getAlerts(), []);
});
