import assert from "node:assert/strict";
import { test } from "node:test";
import { createMemoryStore, HttpStatusError, type Logger } from "../../server/sdk.js";
import { enphaseTokenAlert, parseEnphaseReading } from "./enphase.js";
import {
  combineDays,
  energyOn,
  recordDay,
  type SolarDay,
  type SolarHistory,
  type SolarSample,
  summarizeHistory,
} from "./history.js";
import { emptyIfNoMatches, parseReading, SolarMonitor } from "./monitor.js";

const NOW = Date.parse("2026-06-01T20:00:00Z");

test("reads production, the house meter and active panels", () => {
  const inverter = (index: number, kw: string, measured: string): Array<[string, string]> => [
    [`/sys/devices/inverter/${index}/p3phsumKw`, kw],
    [`/sys/devices/inverter/${index}/msmtEps`, measured],
  ];
  const reading = parseReading(
    new Map([
      ["/sys/livedata/pv_p", "3.25"],
      ["/sys/livedata/pv_en", "10320.5"],
      ["/sys/livedata/net_p", "nan"],
      ["/sys/devices/meter/0/prodMdlNm", "PVS6M0400p"],
      ["/sys/devices/meter/0/p3phsumKw", "3.25"],
      ["/sys/devices/meter/1/prodMdlNm", "PVS6M0400c"],
      ["/sys/devices/meter/1/p3phsumKw", "-4.29"],
      ["/sys/devices/meter/1/netLtea3phsumKwh", "-12748.19"],
      ...inverter(0, "0.31", "2026-06-01T19:55:00Z"),
      ...inverter(1, "0.0001", "2026-06-01T19:55:00Z"),
      ...inverter(10, "0.31", "2026-06-01T12:00:00Z"),
    ]),
    NOW,
  );
  assert.deepEqual(reading, {
    productionKw: 3.25,
    lifetimeKwh: 10320.5,
    houseMeterKw: -4.29,
    houseMeterKwh: -12748.19,
    panelCount: 3,
    activePanels: 1,
  });
});

test("missing or invalid values become null", () => {
  const reading = parseReading(new Map([["/sys/livedata/pv_p", "nan"]]), NOW);
  assert.equal(reading.productionKw, null);
  assert.equal(reading.lifetimeKwh, null);
});

test("daily energy needs a reading from the day before", () => {
  let days: SolarDay[] = recordDay([], "2026-02-28", 100);
  assert.equal(energyOn(days, "2026-02-28"), null);
  days = recordDay(days, "2026-03-01", 104);
  days = recordDay(days, "2026-03-01", 112);
  assert.equal(energyOn(days, "2026-03-01"), 12);
  days = recordDay(days, "2026-03-04", 150);
  assert.equal(energyOn(days, "2026-03-04"), null);
});

test("treats a query without matches as empty but keeps other failures", () => {
  assert.deepEqual(emptyIfNoMatches(new HttpStatusError(400)), []);
  assert.throws(() => emptyIfNoMatches(new HttpStatusError(500)), /HTTP 500/);
});

const log: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const settings = { url: "https://pvs.invalid", password: "" };

function sampleAt(at: Date, productionKw: number | null): SolarSample {
  return {
    at: at.toISOString(),
    productionKw,
    productionKwh: 100,
    houseMeterKw: -1,
    houseMeterKwh: -50,
  };
}

test("surfaces the house meter in the status", async () => {
  const monitor = new SolarMonitor(settings, createMemoryStore<SolarHistory>(), log);
  assert.equal(monitor.getStatus().houseMeterKw, null);

  const variables = new Map([
    ["/sys/devices/meter/1/prodMdlNm", "PVS6M0400c"],
    ["/sys/devices/meter/1/p3phsumKw", "-4.29"],
  ]);
  // Stands in for the network request.
  Object.assign(monitor, { fetchVariables: async () => variables });
  await monitor.poll();
  assert.equal(monitor.getStatus().houseMeterKw, -4.29);
});

test("history keeps today's samples in order and the last 14 days", () => {
  const now = new Date(2026, 2, 20, 15);
  const days: SolarDay[] = Array.from({ length: 16 }, (_, i) => ({
    date: `2026-03-${String(i + 5).padStart(2, "0")}`,
    startKwh: 100,
    endKwh: 110.456,
    complete: true,
  }));
  days[15] = { ...days[15], endKwh: 90, complete: false };
  const store = createMemoryStore<SolarHistory>();
  store.write({
    days,
    samples: [
      sampleAt(new Date(2026, 2, 19, 23, 55), 0),
      sampleAt(new Date(2026, 2, 20, 12), 3),
      sampleAt(new Date(2026, 2, 20, 8), null),
    ],
  });

  const history = new SolarMonitor(settings, store, log).getHistory(now);

  assert.deepEqual(history.samples, [
    {
      at: new Date(2026, 2, 20, 8).toISOString(),
      productionKw: null,
      houseMeterKw: -1,
      consumptionKw: null,
    },
    {
      at: new Date(2026, 2, 20, 12).toISOString(),
      productionKw: 3,
      houseMeterKw: -1,
      consumptionKw: 2,
    },
  ]);
  assert.equal(history.days.length, 14);
  assert.deepEqual(history.days[0], { date: "2026-03-07", kwh: 10.46, complete: true });
  assert.deepEqual(history.days[13], { date: "2026-03-20", kwh: 0, complete: false });
});

test("empty history summarizes to empty lists", () => {
  assert.deepEqual(summarizeHistory({ days: [], samples: [] }, new Date()), {
    samples: [],
    days: [],
  });
});

test("parses Enphase production meter and active microinverters", () => {
  const reading = parseEnphaseReading(
    {
      production: [
        { type: "inverters", activeCount: 12, wNow: 3100, whLifetime: 7_061_562 },
        {
          type: "eim",
          measurementType: "production",
          activeCount: 1,
          wNow: 3250,
          whLifetime: 28_868_500,
        },
      ],
    },
    [
      { serialNumber: "1", lastReportDate: Math.floor(NOW / 1000) - 60, lastReportWatts: 280 },
      { serialNumber: "2", lastReportDate: Math.floor(NOW / 1000) - 60, lastReportWatts: 0 },
      { serialNumber: "3", lastReportDate: Math.floor(NOW / 1000) - 7200, lastReportWatts: 250 },
    ],
    NOW,
  );
  assert.deepEqual(reading, {
    productionKw: 3.25,
    lifetimeKwh: 28868.5,
    panelCount: 3,
    activePanels: 1,
  });
});

test("falls back to Enphase inverter summary when production CT is inactive", () => {
  const reading = parseEnphaseReading(
    {
      production: [
        { type: "inverters", activeCount: 12, wNow: -1, whLifetime: 7_000_000 },
        { type: "eim", measurementType: "production", activeCount: 0, wNow: 0, whLifetime: 0 },
      ],
    },
    [],
    NOW,
  );
  assert.deepEqual(reading, {
    productionKw: 0,
    lifetimeKwh: 7000,
    panelCount: 12,
    activePanels: 0,
  });
});

test("combines SunPower and Enphase readings and keeps separate daily history", async () => {
  const store = createMemoryStore<SolarHistory>();
  store.write({
    days: [{ date: "2026-03-19", startKwh: 10320, endKwh: 10326, complete: true }],
    samples: [],
  });
  const combinedSettings = {
    ...settings,
    enphase: {
      url: "https://envoy.invalid",
      certificateName: "envoy.local",
      token: "not-a-jwt",
    },
  };
  const monitor = new SolarMonitor(combinedSettings, store, log);

  Object.assign(monitor, {
    fetchVariables: async () =>
      new Map([
        ["/sys/livedata/pv_p", "1.1"],
        ["/sys/livedata/pv_en", "10331.5"],
        ["/sys/devices/meter/1/prodMdlNm", "PVS6M0400c"],
        ["/sys/devices/meter/1/p3phsumKw", "-3.0"],
      ]),
    fetchEnphase: async () => ({
      productionKw: 3.2,
      lifetimeKwh: 28868.5,
      panelCount: 12,
      activePanels: 12,
    }),
  });

  await monitor.poll();
  const status = monitor.getStatus();
  assert.equal(status.online, true);
  assert.equal(status.error, undefined);
  assert.equal(Number(status.productionKw?.toFixed(2)), 4.3);
  assert.equal(status.lifetimeKwh, 39200);
  assert.equal(status.houseMeterKw, -3);
  assert.equal(status.panelCount, 12);
  assert.equal(status.activePanels, 12);
  assert.equal(status.arrays?.length, 2);
  assert.equal(status.arrays?.[0].id, "sunpower");
  assert.equal(status.arrays?.[1].id, "enphase");

  // Enphase's first day starts in its own series without inflating SunPower's daily delta.
  const persisted = store.read();
  assert.equal(persisted?.enphaseDays?.length, 1);
  assert.equal(persisted?.enphaseDays?.[0].startKwh, 28868.5);
});

test("stays online with partial error if one solar gateway fails", async () => {
  const combinedSettings = {
    ...settings,
    enphase: {
      url: "https://envoy.invalid",
      certificateName: "envoy.local",
      token: "not-a-jwt",
    },
  };
  const monitor = new SolarMonitor(combinedSettings, createMemoryStore<SolarHistory>(), log);

  Object.assign(monitor, {
    fetchVariables: async () => {
      throw new HttpStatusError(503);
    },
    fetchEnphase: async () => ({
      productionKw: 2.5,
      lifetimeKwh: 28870,
      panelCount: 12,
      activePanels: 10,
    }),
  });

  await monitor.poll();
  const status = monitor.getStatus();
  assert.equal(status.online, true);
  assert.equal(status.error, "SunPower: HTTP 503");
  assert.equal(status.productionKw, 2.5);
  assert.equal(status.arrays?.[0].online, false);
  assert.equal(status.arrays?.[1].online, true);
});

test("combines daily energy across SunPower and Enphase by date", () => {
  const combined = combineDays([
    [
      { date: "2026-03-19", startKwh: 100, endKwh: 106, complete: true },
      { date: "2026-03-20", startKwh: 106, endKwh: 111.5, complete: true },
    ],
    [{ date: "2026-03-20", startKwh: 28800, endKwh: 28818.25, complete: false }],
  ]);
  assert.deepEqual(combined, [
    { date: "2026-03-19", kwh: 6, complete: true },
    { date: "2026-03-20", kwh: 23.75, complete: false },
  ]);
});

test("alerts when Enphase JWT is expiring soon or expired", () => {
  const makeJwt = (expSec: number) => {
    const header = Buffer.from(JSON.stringify({ alg: "ES256" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({ exp: expSec })).toString("base64url");
    return `${header}.${payload}.sig`;
  };
  const nowMs = Date.parse("2027-12-01T00:00:00Z");
  const in10Days = Math.floor(Date.parse("2027-12-11T00:00:00Z") / 1000);
  const in60Days = Math.floor(Date.parse("2028-01-30T00:00:00Z") / 1000);
  const expired = Math.floor(Date.parse("2027-11-25T00:00:00Z") / 1000);

  assert.equal(enphaseTokenAlert(makeJwt(in60Days), { nowMs }), null);
  assert.equal(
    enphaseTokenAlert(makeJwt(in10Days), { nowMs }),
    "Enphase IQ Gateway token expires in 10 days (2027-12-11).",
  );
  assert.equal(
    enphaseTokenAlert(makeJwt(expired), { nowMs }),
    "Enphase IQ Gateway token expired on 2027-11-25.",
  );
});

test("supports consumption-inverted meter mode and computes net grid power", async () => {
  const store = createMemoryStore<SolarHistory>();
  const monitor = new SolarMonitor(
    {
      ...settings,
      houseMeterMode: "consumption-inverted",
      enphase: {
        url: "https://envoy.invalid",
        certificateName: "envoy.local",
        token: "not-a-jwt",
      },
    },
    store,
    log,
  );

  Object.assign(monitor, {
    fetchVariables: async () =>
      new Map([
        ["/sys/livedata/pv_p", "1.0"],
        ["/sys/livedata/pv_en", "10331.0"],
        ["/sys/devices/meter/1/prodMdlNm", "PVS6M0400c"],
        ["/sys/devices/meter/1/p3phsumKw", "-0.8"],
        ["/sys/devices/meter/1/netLtea3phsumKwh", "-12790.5"],
      ]),
    fetchEnphase: async () => ({
      productionKw: 3.0,
      lifetimeKwh: 28868.5,
      panelCount: 12,
      activePanels: 12,
    }),
  });

  await monitor.poll();
  const status = monitor.getStatus();
  assert.equal(status.productionKw, 4.0);
  assert.equal(status.consumptionKw, 0.8);
  assert.equal(Number(status.houseMeterKw?.toFixed(2)), -3.2);
  assert.equal(store.read()?.consumptionDays?.[0].startKwh, 12790.5);
});

test("raises alerts for a silent array or missing panels during midday production", async () => {
  const monitor = new SolarMonitor(
    {
      ...settings,
      enphase: {
        url: "https://envoy.invalid",
        certificateName: "envoy.local",
        token: "not-a-jwt",
      },
    },
    createMemoryStore<SolarHistory>(),
    log,
  );

  Object.assign(monitor, {
    fetchVariables: async () =>
      new Map([
        ["/sys/livedata/pv_p", "0.01"],
        ["/sys/livedata/pv_en", "10331.0"],
      ]),
    fetchEnphase: async () => ({
      productionKw: 2.8,
      lifetimeKwh: 28868.5,
      panelCount: 12,
      activePanels: 11,
    }),
  });

  await monitor.poll();
  const alerts = monitor.getAlerts();
  assert.deepEqual(alerts, [
    "SunPower solar array is producing 0.0 kW while Enphase is at 2.8 kW.",
    "Enphase solar: only 11 of 12 panels producing (2.8 kW).",
  ]);
});
