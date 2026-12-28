import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ActivityLog } from "../activity.js";
import { Notifier } from "../notifier.js";
import type { DbPool, QueryResult, SqlExecutor } from "./client.js";
import { importLegacyJsonData } from "./import-legacy.js";
import { PostgresKvStore } from "./kv-store.js";

test("PostgresKvStore preloads, isolates returned clones, and serializes writes", async () => {
  const rows = new Map<string, unknown>([["alexa-auth", { cookie: "abc" }]]);
  const db: SqlExecutor = {
    async query<Row = Record<string, unknown>>(text: string, values?: readonly unknown[]) {
      if (text.includes("SELECT key, value FROM kv_store")) {
        return {
          rows: [...rows.entries()].map(([key, value]) => ({ key, value }) as Row),
          rowCount: rows.size,
        };
      }
      if (text.includes("INSERT INTO kv_store")) {
        rows.set(String(values?.[0]), JSON.parse(String(values?.[1])));
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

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
  assert.deepEqual(rows.get("alexa-auth"), { cookie: "refreshed" });
});

test("importLegacyJsonData migrates all legacy JSON files once and skips on repeat runs", async (t) => {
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

  const kv = new Map<string, unknown>();
  const inserted: Record<string, number> = {
    activity: 0,
    notifications: 0,
    thermostat: 0,
    solarDays: 0,
    solarSamples: 0,
  };

  const executor: SqlExecutor = {
    async query<Row = Record<string, unknown>>(
      text: string,
      values?: readonly unknown[],
    ): Promise<QueryResult<Row>> {
      if (text.includes("SELECT key FROM kv_store")) {
        const key = String(values?.[0]);
        return { rows: kv.has(key) ? ([{ key }] as Row[]) : [], rowCount: kv.has(key) ? 1 : 0 };
      }
      if (text.includes("INSERT INTO kv_store")) {
        const key = String(values?.[0]);
        if (kv.has(key)) return { rows: [], rowCount: 0 };
        kv.set(key, JSON.parse(String(values?.[1])));
        return { rows: [], rowCount: 1 };
      }
      if (text.includes("INSERT INTO activity_events")) inserted.activity += 1;
      else if (text.includes("INSERT INTO notifications")) inserted.notifications += 1;
      else if (text.includes("INSERT INTO thermostat_events")) inserted.thermostat += 1;
      else if (text.includes("INSERT INTO solar_days")) inserted.solarDays += 1;
      else if (text.includes("INSERT INTO solar_samples")) inserted.solarSamples += 1;
      return { rows: [], rowCount: 1 };
    },
  };

  const db: DbPool = {
    query: executor.query,
    withTransaction: (fn) => fn(executor),
    close: async () => {},
  };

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
  assert.deepEqual(kv.get("alexa-auth"), { cookie: "xyz" });
  assert.ok(kv.has("_legacy_json_imported_at"));

  const second = await importLegacyJsonData(db, dir);
  assert.equal(second.skipped, true);
  assert.equal(inserted.activity, 1);
});

test("ActivityLog and Notifier persist to and query from Postgres", async () => {
  const activityRows: Array<Record<string, unknown>> = [];
  const notificationRows: Array<Record<string, unknown>> = [];

  const db: SqlExecutor = {
    async query<Row = Record<string, unknown>>(text: string, values?: readonly unknown[]) {
      if (text.includes("INSERT INTO activity_events")) {
        activityRows.unshift({
          id: values?.[0],
          occurred_at: values?.[1],
          source: values?.[2],
          category: values?.[3],
          title: values?.[4],
          detail: values?.[5],
          tone: values?.[6],
        });
        return { rows: [], rowCount: 1 };
      }
      if (text.includes("FROM activity_events")) {
        return { rows: activityRows as Row[], rowCount: activityRows.length };
      }
      if (text.includes("INSERT INTO notifications")) {
        notificationRows.unshift({
          id: values?.[0],
          sent_at: values?.[1],
          mode: values?.[2],
          device: values?.[3],
          message: values?.[4],
          urgent: values?.[5],
          status: values?.[6],
          reason: values?.[7],
          source: values?.[8],
        });
        return { rows: [], rowCount: 1 };
      }
      if (text.includes("FROM notifications")) {
        return { rows: notificationRows as Row[], rowCount: notificationRows.length };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  const activity = new ActivityLog({ db });
  await activity.load();
  activity.record("matter", { category: "home", title: "Opened blinds", tone: "ok" });
  const events = await activity.query({ limit: 10 });
  assert.equal(events.length, 1);
  assert.equal(events[0].title, "Opened blinds");

  const notifier = new Notifier("", { db });
  notifier.speaker = { defaultDevice: "Echo", speak: async () => {} };
  await notifier.load();
  await notifier.send({ mode: "speak", message: "Laundry is done", source: "http" });
  const logs = await notifier.query(10);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].message, "Laundry is done");
});
