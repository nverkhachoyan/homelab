import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { errorMessage } from "../errors.js";
import { createLogger } from "../logger.js";
import type { ActivityEntry, NotificationLogEntry } from "../types.js";
import type { HubDb } from "./client.js";
import {
  activityEvents,
  kvStore,
  notifications,
  solarDays,
  solarSamples,
  thermostatEvents,
} from "./schema.js";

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

async function importActivity(tx: HubDb, raw: unknown): Promise<number> {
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
    const inserted = await tx
      .insert(activityEvents)
      .values({
        id: item.id,
        occurredAt: new Date(item.timestamp),
        source: item.source,
        category: item.category,
        title: item.title,
        detail: typeof item.detail === "string" ? item.detail : null,
        tone: item.tone,
      })
      .onConflictDoNothing({ target: activityEvents.id })
      .returning({ id: activityEvents.id });
    count += inserted.length;
  }
  return count;
}

async function importNotifications(tx: HubDb, raw: unknown): Promise<number> {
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
    const inserted = await tx
      .insert(notifications)
      .values({
        id: item.id,
        sentAt: new Date(item.timestamp),
        mode: item.mode,
        device: item.device,
        message: item.message,
        urgent: Boolean(item.urgent),
        status: item.status,
        reason: typeof item.reason === "string" ? item.reason : null,
        source: item.source,
      })
      .onConflictDoNothing({ target: notifications.id })
      .returning({ id: notifications.id });
    count += inserted.length;
  }
  return count;
}

async function importThermostatEvents(tx: HubDb, raw: unknown): Promise<number> {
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
    const inserted = await tx
      .insert(thermostatEvents)
      .values({
        occurredAt: new Date(item.at),
        kind: item.kind,
        fromValue: String(item.from),
        toValue: String(item.to),
        source: item.source === "hub" || item.source === "external" ? item.source : null,
        currentTempF: finiteOrNull(item.currentTempF),
        ranSeconds: finiteOrNull(item.ranSeconds),
      })
      .onConflictDoNothing({
        target: [
          thermostatEvents.occurredAt,
          thermostatEvents.kind,
          thermostatEvents.fromValue,
          thermostatEvents.toValue,
        ],
      })
      .returning({ id: thermostatEvents.id });
    count += inserted.length;
  }
  return count;
}

async function importSolarHistory(
  tx: HubDb,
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
      const inserted = await tx
        .insert(solarDays)
        .values({
          series,
          day: day.date,
          startKwh: day.startKwh,
          endKwh: day.endKwh,
          complete: Boolean(day.complete),
        })
        .onConflictDoNothing({ target: [solarDays.series, solarDays.day] })
        .returning({ day: solarDays.day });
      days += inserted.length;
    }
  }

  if (Array.isArray(history.samples)) {
    for (const sample of history.samples) {
      if (!sample || typeof sample.at !== "string") continue;
      const inserted = await tx
        .insert(solarSamples)
        .values({
          sampledAt: new Date(sample.at),
          productionKw: finiteOrNull(sample.productionKw),
          productionKwh: finiteOrNull(sample.productionKwh),
          houseMeterKw: finiteOrNull(sample.houseMeterKw),
          houseMeterKwh: finiteOrNull(sample.houseMeterKwh),
          consumptionKw: finiteOrNull(sample.consumptionKw),
        })
        .onConflictDoNothing({ target: solarSamples.sampledAt })
        .returning({ sampledAt: solarSamples.sampledAt });
      samples += inserted.length;
    }
  }

  return { days, samples };
}

/**
 * Performs a one-time idempotent import of legacy `<dataDir>/*.json` files into PostgreSQL.
 * Leaves the original JSON files untouched on disk as a fallback snapshot.
 */
export async function importLegacyJsonData(
  db: HubDb,
  dataDir: string,
): Promise<LegacyImportSummary> {
  const marker = await db
    .select({ key: kvStore.key })
    .from(kvStore)
    .where(eq(kvStore.key, MARKER_KEY));
  if (marker.length > 0) {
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

  await db.transaction(async (tx) => {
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
      const inserted = await tx
        .insert(kvStore)
        .values({ key, value, updatedAt: new Date() })
        .onConflictDoNothing({ target: kvStore.key })
        .returning({ key: kvStore.key });
      summary.kvKeys += inserted.length;
    }

    await tx
      .insert(kvStore)
      .values({
        key: MARKER_KEY,
        value: { importedAt: new Date().toISOString() },
        updatedAt: new Date(),
      })
      .onConflictDoNothing({ target: kvStore.key });
  });

  if (files.length > 0) {
    log.info(
      `imported legacy JSON from ${dataDir}: kv=${summary.kvKeys}, activity=${summary.activity}, notifications=${summary.notifications}, thermostat=${summary.thermostatEvents}, solarDays=${summary.solarDays}, solarSamples=${summary.solarSamples}`,
    );
  }
  return summary;
}
