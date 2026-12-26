import assert from "node:assert/strict";
import { test } from "node:test";
import { createMemoryStore, HttpStatusError, type Logger } from "../../server/sdk.js";
import {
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

const log: Logger = { info: () => {}, warn: () => {}, error: () => {} };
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
    { at: new Date(2026, 2, 20, 8).toISOString(), productionKw: null, houseMeterKw: -1 },
    { at: new Date(2026, 2, 20, 12).toISOString(), productionKw: 3, houseMeterKw: -1 },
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
