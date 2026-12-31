import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { ThermostatHistory } from "../../plugins/homekit-thermostat/history.js";
import { SolarMonitor } from "../../plugins/sunpower/monitor.js";
import { ActivityLog } from "../activity.js";
import { createLogger } from "../logger.js";
import { Notifier } from "../notifier.js";
import { createMemoryStore } from "../store.js";
import { importLegacyJsonData } from "./import-legacy.js";
import { PostgresKvStore } from "./kv-store.js";
import {
  activityEvents,
  kvStore,
  notifications,
  solarDays,
  solarSamples,
  thermostatEvents,
} from "./schema.js";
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

test("importLegacyJsonData migrates all legacy JSON files once and skips on repeat runs", async (t) => {
  const { db } = await openTestDb(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-legacy-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  fs.writeFileSync(
    path.join(dir, "activity.json"),
    JSON.stringify([
      {
        id: "act-1",
        timestamp: "2026-12-27T10:00:00Z",
        source: "frigate",
        category: "security",
        title: "Doorbell pressed",
        tone: "warn",
      },
    ]),
  );
  fs.writeFileSync(
    path.join(dir, "notifications.json"),
    JSON.stringify([
      {
        id: "not-1",
        timestamp: "2026-12-27T10:00:01Z",
        mode: "announce",
        device: "Echo",
        message: "Someone is at the door",
        urgent: false,
        status: "sent",
        source: "frigate",
      },
    ]),
  );
  fs.writeFileSync(
    path.join(dir, "homekit-thermostat-history.json"),
    JSON.stringify([
      {
        at: "2026-12-27T09:00:00Z",
        kind: "action",
        from: "idle",
        to: "heating",
        currentTempF: 68,
        ranSeconds: null,
      },
    ]),
  );
  fs.writeFileSync(
    path.join(dir, "sunpower-history.json"),
    JSON.stringify({
      days: [{ date: "2026-12-27", startKwh: 100, endKwh: 112.5, complete: true }],
      enphaseDays: [{ date: "2026-12-27", startKwh: 50, endKwh: 58, complete: true }],
      samples: [
        {
          at: "2026-12-27T12:00:00Z",
          productionKw: 4.2,
          productionKwh: 170.5,
          houseMeterKw: -2.1,
          houseMeterKwh: 400,
          consumptionKw: 2.1,
        },
      ],
    }),
  );
  fs.writeFileSync(path.join(dir, "alexa-auth.json"), JSON.stringify({ cookie: "xyz" }));
  fs.writeFileSync(path.join(dir, "active-alerts.json"), JSON.stringify([]));

  const first = await importLegacyJsonData(db, dir);
  assert.deepEqual(first, {
    skipped: false,
    kvKeys: 2,
    activity: 1,
    notifications: 1,
    thermostatEvents: 1,
    solarDays: 2,
    solarSamples: 1,
  });

  assert.equal((await db.select().from(activityEvents)).length, 1);
  assert.equal((await db.select().from(notifications)).length, 1);
  assert.equal((await db.select().from(thermostatEvents)).length, 1);
  assert.equal((await db.select().from(solarDays)).length, 2);
  assert.equal((await db.select().from(solarSamples)).length, 1);

  const alexaRow = await db.select().from(kvStore).where(eq(kvStore.key, "alexa-auth"));
  assert.deepEqual(alexaRow[0]?.value, { cookie: "xyz" });
  const markerRow = await db
    .select()
    .from(kvStore)
    .where(eq(kvStore.key, "_legacy_json_imported_at"));
  assert.equal(markerRow.length, 1);

  const second = await importLegacyJsonData(db, dir);
  assert.equal(second.skipped, true);
  assert.equal((await db.select().from(activityEvents)).length, 1);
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

  const thermostat = new ThermostatHistory(
    createMemoryStore(),
    createLogger("test"),
    undefined,
    db,
  );
  await thermostat.load();
  thermostat.noteHubRequest({ mode: "heat", targetTempF: 71 });
  thermostat.record(
    { mode: "off", targetTempF: 68, action: "idle", currentTempF: 67 },
    { mode: "heat", targetTempF: 71, action: "heating", currentTempF: 67 },
  );
  const tEvents = await thermostat.query(10);
  assert.equal(tEvents.length, 3);
  const reloadedThermostat = new ThermostatHistory(
    createMemoryStore(),
    createLogger("test"),
    undefined,
    db,
  );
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
    createMemoryStore(),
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

test("importLegacyJsonData skips malformed records and leaves marker unset on unreadable files", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { db } = await openTestDb(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-legacy-bad-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  fs.writeFileSync(
    path.join(dir, "activity.json"),
    JSON.stringify([
      {
        id: "a-good",
        timestamp: "2026-12-30T10:00:00Z",
        source: "matter",
        category: "home",
        title: "Good",
        tone: "ok",
      },
      {
        id: "a-bad-date",
        timestamp: "not-a-date",
        source: "matter",
        category: "home",
        title: "Bad date",
        tone: "ok",
      },
      {
        id: "a-bad-cat",
        timestamp: "2026-12-30T10:01:00Z",
        source: "matter",
        category: "unknown-cat",
        title: "Bad cat",
        tone: "ok",
      },
    ]),
  );
  fs.writeFileSync(
    path.join(dir, "homekit-thermostat-history.json"),
    JSON.stringify([
      {
        at: "2026-12-30T10:00:00Z",
        kind: "action",
        from: "heating",
        to: "idle",
        ranSeconds: 42.7,
      },
    ]),
  );
  fs.writeFileSync(path.join(dir, "null-file.json"), "null");
  fs.writeFileSync(path.join(dir, "corrupt.json"), "{broken");
  fs.writeFileSync(path.join(dir, "role-permissions.json"), JSON.stringify({ role: "imported" }));

  const first = await importLegacyJsonData(db, dir);
  assert.equal(first.skipped, false);
  assert.equal(first.activity, 1);
  assert.equal(first.thermostatEvents, 1);
  assert.equal(first.kvKeys, 1);

  // Simulate migrateKvHubState removing role-permissions from kv_store after migration.
  await db.delete(kvStore).where(eq(kvStore.key, "role-permissions"));

  // Re-running while corrupt.json is still broken must NOT re-import already-imported files.
  const retryWhileCorrupt = await importLegacyJsonData(db, dir);
  assert.equal(retryWhileCorrupt.skipped, false);
  assert.equal(retryWhileCorrupt.kvKeys, 0);
  const restored = await db.select().from(kvStore).where(eq(kvStore.key, "role-permissions"));
  assert.equal(restored.length, 0);

  // Repair the corrupt file; only the previously unreadable file is imported and marker is written.
  fs.writeFileSync(path.join(dir, "corrupt.json"), JSON.stringify({ fixed: true }));
  const second = await importLegacyJsonData(db, dir);
  assert.equal(second.skipped, false);
  assert.equal(second.kvKeys, 1);
  assert.equal((await importLegacyJsonData(db, dir)).skipped, true);
});
