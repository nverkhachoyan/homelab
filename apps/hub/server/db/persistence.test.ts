import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { ThermostatHistory } from "../../plugins/homekit-thermostat/history.js";
import { SolarMonitor } from "../../plugins/sunpower/monitor.js";
import { ActivityLog } from "../activity.js";
import { createLogger } from "../logger.js";
import { Notifier } from "../notifier.js";
import { PostgresKvStore } from "./kv-store.js";
import { kvStore, solarDays, solarSamples } from "./schema.js";
import { openTestDb } from "./test-db.js";

test("PostgresKvStore preloads, isolates returned clones, and serializes writes", async (t) => {
  const { db } = await openTestDb(t);
  await db.insert(kvStore).values({ key: "alexa-auth", value: { cookie: "abc" } });

  const kv = new PostgresKvStore(db);
  await kv.preload();

  const alexa = kv.forKey<{ cookie: string }>("alexa-auth");
  const initial = alexa.read();
  assert.deepEqual(initial, { cookie: "abc" });
  if (initial) initial.cookie = "mutated-locally";
  assert.deepEqual(alexa.read(), { cookie: "abc" });

  alexa.write({ cookie: "refreshed" });
  assert.deepEqual(alexa.read(), { cookie: "refreshed" });
  await kv.flush();

  const rows = await db.select().from(kvStore).where(eq(kvStore.key, "alexa-auth"));
  assert.deepEqual(rows[0]?.value, { cookie: "refreshed" });
});

test("ActivityLog, Notifier, ThermostatHistory, and SolarMonitor persist to and query from Postgres", async (t) => {
  const { db } = await openTestDb(t);

  const activity = new ActivityLog({ db });
  await activity.load();
  activity.record("matter", {
    category: "home",
    title: "Opened blinds",
    detail: "Living room",
    tone: "ok",
  });
  activity.record("frigate", { category: "security", title: "Motion detected", tone: "warn" });
  const allEvents = await activity.query({ limit: 10 });
  assert.equal(allEvents.length, 2);
  const filtered = await activity.query({ category: "home", q: "living" });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].title, "Opened blinds");

  const notifier = new Notifier({ db });
  notifier.speaker = { defaultDevice: "Echo", speak: async () => {} };
  await notifier.load();
  await notifier.send({ mode: "speak", message: "Laundry is done", source: "http" });
  const logs = await notifier.query(10);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].message, "Laundry is done");

  const thermostat = new ThermostatHistory(createLogger("test"), undefined, db);
  await thermostat.load();
  thermostat.noteHubRequest({ mode: "heat", targetTempF: 71 });
  thermostat.record(
    { mode: "off", targetTempF: 68, action: "idle", currentTempF: 67 },
    { mode: "heat", targetTempF: 71, action: "heating", currentTempF: 67 },
  );
  const tEvents = await thermostat.query(10);
  assert.equal(tEvents.length, 3);
  const reloadedThermostat = new ThermostatHistory(createLogger("test"), undefined, db);
  await reloadedThermostat.load();
  assert.equal(reloadedThermostat.list(10).length, 3);

  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 5, 15, 12, 0, 0) });
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const recentAt = new Date(now.getTime() - 60_000);
  await db.insert(solarDays).values({
    series: "sunpower",
    day: today,
    startKwh: 10,
    endKwh: 25,
    complete: true,
  });
  await db.insert(solarSamples).values({
    sampledAt: recentAt,
    productionKw: 3.5,
    productionKwh: 25,
    houseMeterKw: -1.5,
    houseMeterKwh: 100,
    consumptionKw: 2.0,
  });
  const monitor = new SolarMonitor(
    { url: "https://pvs.local", password: "pw" },
    createLogger("test"),
    db,
  );
  await monitor.load();
  const history = monitor.getHistory(now, 14);
  assert.equal(history.days.length, 1);
  assert.equal(history.days[0].kwh, 15);
  assert.equal(history.samples.length, 1);
  assert.equal(history.samples[0].productionKw, 3.5);
});
