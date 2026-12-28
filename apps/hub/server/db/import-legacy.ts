import fs from "node:fs";
import path from "node:path";
import { errorMessage } from "../errors.js";
import { createLogger } from "../logger.js";
import type { ActivityEntry, NotificationLogEntry } from "../types.js";
import type { DbPool, SqlExecutor } from "./client.js";

const log = createLogger("legacy-import");
const MARKER_KEY = "_legacy_json_imported_at";

const DEDICATED_FILES = new Set([
  "activity.json",
  "notifications.json",
  "homekit-thermostat-history.json",
  "sunpower-history.json",
]);

interface LegacyThermostatEvent {
  at?: unknown;
  kind?: unknown;
  from?: unknown;
  to?: unknown;
  source?: unknown;
  currentTempF?: unknown;
  ranSeconds?: unknown;
}

interface LegacySolarDay {
  date?: unknown;
  startKwh?: unknown;
  endKwh?: unknown;
  complete?: unknown;
}

interface LegacySolarSample {
  at?: unknown;
  productionKw?: unknown;
  productionKwh?: unknown;
  houseMeterKw?: unknown;
  houseMeterKwh?: unknown;
  consumptionKw?: unknown;
}

interface LegacySolarHistory {
  days?: LegacySolarDay[];
  enphaseDays?: LegacySolarDay[];
  consumptionDays?: LegacySolarDay[];
  samples?: LegacySolarSample[];
}

export interface LegacyImportSummary {
  skipped: boolean;
  kvKeys: number;
  activity: number;
  notifications: number;
  thermostatEvents: number;
  solarDays: number;
  solarSamples: number;
}

function readJsonFile(file: string): unknown {
  if (!fs.existsSync(file)) return undefined;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    log.warn(`could not read ${file}: ${errorMessage(err)}`);
    return undefined;
  }
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

async function importActivity(tx: SqlExecutor, raw: unknown): Promise<number> {
  if (!Array.isArray(raw)) return 0;
  let count = 0;
  for (const item of raw as Partial<ActivityEntry>[]) {
    if (
      !item ||
      typeof item.id !== "string" ||
      typeof item.timestamp !== "string" ||
      typeof item.source !== "string" ||
      typeof item.category !== "string" ||
      typeof item.title !== "string" ||
      typeof item.tone !== "string"
    ) {
      continue;
    }
    const res = await tx.query(
      `
      INSERT INTO activity_events (id, occurred_at, source, category, title, detail, tone)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (id) DO NOTHING
      `,
      [
        item.id,
        item.timestamp,
        item.source,
        item.category,
        item.title,
        typeof item.detail === "string" ? item.detail : null,
        item.tone,
      ],
    );
    count += res.rowCount ?? 0;
  }
  return count;
}

async function importNotifications(tx: SqlExecutor, raw: unknown): Promise<number> {
  if (!Array.isArray(raw)) return 0;
  let count = 0;
  for (const item of raw as Partial<NotificationLogEntry>[]) {
    if (
      !item ||
      typeof item.id !== "string" ||
      typeof item.timestamp !== "string" ||
      typeof item.mode !== "string" ||
      typeof item.device !== "string" ||
      typeof item.message !== "string" ||
      typeof item.status !== "string" ||
      typeof item.source !== "string"
    ) {
      continue;
    }
    const res = await tx.query(
      `
      INSERT INTO notifications (id, sent_at, mode, device, message, urgent, status, reason, source)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      ON CONFLICT (id) DO NOTHING
      `,
      [
        item.id,
        item.timestamp,
        item.mode,
        item.device,
        item.message,
        Boolean(item.urgent),
        item.status,
        typeof item.reason === "string" ? item.reason : null,
        item.source,
      ],
    );
    count += res.rowCount ?? 0;
  }
  return count;
}

async function importThermostatEvents(tx: SqlExecutor, raw: unknown): Promise<number> {
  if (!Array.isArray(raw)) return 0;
  let count = 0;
  for (const item of raw as LegacyThermostatEvent[]) {
    if (
      !item ||
      typeof item.at !== "string" ||
      (item.kind !== "mode" && item.kind !== "target" && item.kind !== "action") ||
      item.from === undefined ||
      item.to === undefined
    ) {
      continue;
    }
    const res = await tx.query(
      `
      INSERT INTO thermostat_events
        (occurred_at, kind, from_value, to_value, source, current_temp_f, ran_seconds)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (occurred_at, kind, from_value, to_value) DO NOTHING
      `,
      [
        item.at,
        item.kind,
        String(item.from),
        String(item.to),
        typeof item.source === "string" ? item.source : null,
        finiteOrNull(item.currentTempF),
        finiteOrNull(item.ranSeconds),
      ],
    );
    count += res.rowCount ?? 0;
  }
  return count;
}

async function importSolarHistory(
  tx: SqlExecutor,
  raw: unknown,
): Promise<{ days: number; samples: number }> {
  if (!raw || typeof raw !== "object") return { days: 0, samples: 0 };
  const history = raw as LegacySolarHistory;
  let days = 0;
  let samples = 0;

  const seriesMap: ReadonlyArray<
    ["sunpower" | "enphase" | "consumption", LegacySolarDay[] | undefined]
  > = [
    ["sunpower", history.days],
    ["enphase", history.enphaseDays],
    ["consumption", history.consumptionDays],
  ];

  for (const [series, rows] of seriesMap) {
    if (!Array.isArray(rows)) continue;
    for (const day of rows) {
      if (
        !day ||
        typeof day.date !== "string" ||
        typeof day.startKwh !== "number" ||
        typeof day.endKwh !== "number"
      ) {
        continue;
      }
      const res = await tx.query(
        `
        INSERT INTO solar_days (series, day, start_kwh, end_kwh, complete)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (series, day) DO NOTHING
        `,
        [series, day.date, day.startKwh, day.endKwh, Boolean(day.complete)],
      );
      days += res.rowCount ?? 0;
    }
  }

  if (Array.isArray(history.samples)) {
    for (const sample of history.samples) {
      if (!sample || typeof sample.at !== "string") continue;
      const res = await tx.query(
        `
        INSERT INTO solar_samples
          (sampled_at, production_kw, production_kwh, house_meter_kw, house_meter_kwh, consumption_kw)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (sampled_at) DO NOTHING
        `,
        [
          sample.at,
          finiteOrNull(sample.productionKw),
          finiteOrNull(sample.productionKwh),
          finiteOrNull(sample.houseMeterKw),
          finiteOrNull(sample.houseMeterKwh),
          finiteOrNull(sample.consumptionKw),
        ],
      );
      samples += res.rowCount ?? 0;
    }
  }

  return { days, samples };
}

/**
 * Performs a one-time idempotent import of legacy `<dataDir>/*.json` files into PostgreSQL.
 * Leaves the original JSON files untouched on disk as a fallback snapshot.
 */
export async function importLegacyJsonData(
  db: DbPool,
  dataDir: string,
): Promise<LegacyImportSummary> {
  const marker = await db.query<{ key: string }>("SELECT key FROM kv_store WHERE key = $1", [
    MARKER_KEY,
  ]);
  if (marker.rows.length > 0) {
    return {
      skipped: true,
      kvKeys: 0,
      activity: 0,
      notifications: 0,
      thermostatEvents: 0,
      solarDays: 0,
      solarSamples: 0,
    };
  }

  const summary: LegacyImportSummary = {
    skipped: false,
    kvKeys: 0,
    activity: 0,
    notifications: 0,
    thermostatEvents: 0,
    solarDays: 0,
    solarSamples: 0,
  };

  const files = fs.existsSync(dataDir)
    ? fs.readdirSync(dataDir).filter((name) => name.endsWith(".json"))
    : [];

  await db.withTransaction(async (tx) => {
    summary.activity = await importActivity(tx, readJsonFile(path.join(dataDir, "activity.json")));
    summary.notifications = await importNotifications(
      tx,
      readJsonFile(path.join(dataDir, "notifications.json")),
    );
    summary.thermostatEvents = await importThermostatEvents(
      tx,
      readJsonFile(path.join(dataDir, "homekit-thermostat-history.json")),
    );
    const solar = await importSolarHistory(
      tx,
      readJsonFile(path.join(dataDir, "sunpower-history.json")),
    );
    summary.solarDays = solar.days;
    summary.solarSamples = solar.samples;

    for (const filename of files) {
      if (DEDICATED_FILES.has(filename)) continue;
      const value = readJsonFile(path.join(dataDir, filename));
      if (value === undefined) continue;
      const key = filename.slice(0, -5);
      const res = await tx.query(
        `
        INSERT INTO kv_store (key, value, updated_at)
        VALUES ($1, $2::jsonb, now())
        ON CONFLICT (key) DO NOTHING
        `,
        [key, JSON.stringify(value)],
      );
      summary.kvKeys += res.rowCount ?? 0;
    }

    await tx.query(
      `
      INSERT INTO kv_store (key, value, updated_at)
      VALUES ($1, $2::jsonb, now())
      ON CONFLICT (key) DO NOTHING
      `,
      [MARKER_KEY, JSON.stringify({ importedAt: new Date().toISOString() })],
    );
  });

  if (files.length > 0) {
    log.info(
      `imported legacy JSON from ${dataDir}: kv=${summary.kvKeys}, activity=${summary.activity}, notifications=${summary.notifications}, thermostat=${summary.thermostatEvents}, solarDays=${summary.solarDays}, solarSamples=${summary.solarSamples}`,
    );
  }
  return summary;
}
