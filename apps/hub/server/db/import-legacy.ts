import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { errorMessage } from "../errors.js";
import { createLogger } from "../logger.js";
import type {
  ActivityCategory,
  ActivityEntry,
  NotificationLogEntry,
  NotifyMode,
  Tone,
} from "../types.js";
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
const PARTIAL_FILES_KEY = "_legacy_json_imported_files";

const ACTIVITY_CATEGORIES = new Set<ActivityCategory>(["home", "security", "system", "notify"]);
const ACTIVITY_TONES = new Set<Tone>(["ok", "warn", "err", "muted"]);
const NOTIFICATION_MODES = new Set<NotifyMode>(["speak", "announce"]);
const NOTIFICATION_STATUSES = new Set<NotificationLogEntry["status"]>(["sent", "skipped", "error"]);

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

type ReadFileResult = { ok: true; exists: boolean; value: unknown } | { ok: false };

function readJsonFile(file: string): ReadFileResult {
  if (!fs.existsSync(file)) return { ok: true, exists: false, value: undefined };
  try {
    return { ok: true, exists: true, value: JSON.parse(fs.readFileSync(file, "utf8")) };
  } catch (err) {
    log.warn(`could not read ${file}: ${errorMessage(err)}`);
    return { ok: false };
  }
}

function parseValidDate(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function finiteIntOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null;
}

async function importActivity(
  tx: HubDb,
  raw: unknown,
): Promise<{ count: number; dropped: number }> {
  if (!Array.isArray(raw)) return { count: 0, dropped: 0 };
  let count = 0;
  let dropped = 0;
  for (const item of raw as Partial<ActivityEntry>[]) {
    const occurredAt = parseValidDate(item?.timestamp);
    if (
      !item ||
      !occurredAt ||
      typeof item.id !== "string" ||
      typeof item.source !== "string" ||
      typeof item.category !== "string" ||
      !ACTIVITY_CATEGORIES.has(item.category as ActivityCategory) ||
      typeof item.title !== "string" ||
      typeof item.tone !== "string" ||
      !ACTIVITY_TONES.has(item.tone as Tone)
    ) {
      dropped += 1;
      continue;
    }
    const inserted = await tx
      .insert(activityEvents)
      .values({
        id: item.id,
        occurredAt,
        source: item.source,
        category: item.category as ActivityCategory,
        title: item.title,
        detail: typeof item.detail === "string" ? item.detail : null,
        tone: item.tone as Tone,
      })
      .onConflictDoNothing({ target: activityEvents.id })
      .returning({ id: activityEvents.id });
    count += inserted.length;
  }
  return { count, dropped };
}

async function importNotifications(
  tx: HubDb,
  raw: unknown,
): Promise<{ count: number; dropped: number }> {
  if (!Array.isArray(raw)) return { count: 0, dropped: 0 };
  let count = 0;
  let dropped = 0;
  for (const item of raw as Partial<NotificationLogEntry>[]) {
    const sentAt = parseValidDate(item?.timestamp);
    if (
      !item ||
      !sentAt ||
      typeof item.id !== "string" ||
      typeof item.mode !== "string" ||
      !NOTIFICATION_MODES.has(item.mode as NotifyMode) ||
      typeof item.device !== "string" ||
      typeof item.message !== "string" ||
      typeof item.status !== "string" ||
      !NOTIFICATION_STATUSES.has(item.status as NotificationLogEntry["status"]) ||
      typeof item.source !== "string"
    ) {
      dropped += 1;
      continue;
    }
    const inserted = await tx
      .insert(notifications)
      .values({
        id: item.id,
        sentAt,
        mode: item.mode as NotifyMode,
        device: item.device,
        message: item.message,
        urgent: Boolean(item.urgent),
        status: item.status as NotificationLogEntry["status"],
        reason: typeof item.reason === "string" ? item.reason : null,
        source: item.source,
      })
      .onConflictDoNothing({ target: notifications.id })
      .returning({ id: notifications.id });
    count += inserted.length;
  }
  return { count, dropped };
}

async function importThermostatEvents(
  tx: HubDb,
  raw: unknown,
): Promise<{ count: number; dropped: number }> {
  if (!Array.isArray(raw)) return { count: 0, dropped: 0 };
  let count = 0;
  let dropped = 0;
  for (const item of raw as LegacyThermostatEvent[]) {
    const occurredAt = parseValidDate(item?.at);
    if (
      !item ||
      !occurredAt ||
      (item.kind !== "mode" && item.kind !== "target" && item.kind !== "action") ||
      item.from === undefined ||
      item.to === undefined
    ) {
      dropped += 1;
      continue;
    }
    const inserted = await tx
      .insert(thermostatEvents)
      .values({
        occurredAt,
        kind: item.kind,
        fromValue: String(item.from),
        toValue: String(item.to),
        source: item.source === "hub" || item.source === "external" ? item.source : null,
        currentTempF: finiteOrNull(item.currentTempF),
        ranSeconds: finiteIntOrNull(item.ranSeconds),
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
  return { count, dropped };
}

async function importSolarHistory(
  tx: HubDb,
  raw: unknown,
): Promise<{ days: number; samples: number; dropped: number }> {
  if (!raw || typeof raw !== "object") return { days: 0, samples: 0, dropped: 0 };
  const history = raw as LegacySolarHistory;
  let days = 0;
  let samples = 0;
  let dropped = 0;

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
        !Number.isFinite(day.startKwh) ||
        typeof day.endKwh !== "number" ||
        !Number.isFinite(day.endKwh)
      ) {
        dropped += 1;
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
      const sampledAt = parseValidDate(sample?.at);
      if (!sample || !sampledAt) {
        dropped += 1;
        continue;
      }
      const inserted = await tx
        .insert(solarSamples)
        .values({
          sampledAt,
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

  return { days, samples, dropped };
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

  if (!fs.existsSync(dataDir)) {
    return summary;
  }

  const [partialRow] = await db
    .select({ value: kvStore.value })
    .from(kvStore)
    .where(eq(kvStore.key, PARTIAL_FILES_KEY));
  const alreadyImported = new Set<string>(
    Array.isArray(partialRow?.value)
      ? partialRow.value.filter((item): item is string => typeof item === "string")
      : [],
  );

  const files = fs.readdirSync(dataDir).filter((name) => name.endsWith(".json"));
  let readErrors = 0;
  let droppedRecords = 0;
  const newlyImported: string[] = [];

  const readPendingFile = (filename: string): { skip: true } | { skip: false; value: unknown } => {
    if (alreadyImported.has(filename)) return { skip: true };
    const result = readJsonFile(path.join(dataDir, filename));
    if (!result.ok) {
      readErrors += 1;
      return { skip: true };
    }
    if (result.exists) newlyImported.push(filename);
    return { skip: false, value: result.value };
  };

  await db.transaction(async (tx) => {
    const activityFile = readPendingFile("activity.json");
    if (!activityFile.skip) {
      const activityRes = await importActivity(tx, activityFile.value);
      summary.activity = activityRes.count;
      droppedRecords += activityRes.dropped;
    }

    const notifFile = readPendingFile("notifications.json");
    if (!notifFile.skip) {
      const notifRes = await importNotifications(tx, notifFile.value);
      summary.notifications = notifRes.count;
      droppedRecords += notifRes.dropped;
    }

    const thermoFile = readPendingFile("homekit-thermostat-history.json");
    if (!thermoFile.skip) {
      const thermoRes = await importThermostatEvents(tx, thermoFile.value);
      summary.thermostatEvents = thermoRes.count;
      droppedRecords += thermoRes.dropped;
    }

    const solarFile = readPendingFile("sunpower-history.json");
    if (!solarFile.skip) {
      const solar = await importSolarHistory(tx, solarFile.value);
      summary.solarDays = solar.days;
      summary.solarSamples = solar.samples;
      droppedRecords += solar.dropped;
    }

    for (const filename of files) {
      if (DEDICATED_FILES.has(filename)) continue;
      const kvFile = readPendingFile(filename);
      if (kvFile.skip || kvFile.value === undefined || kvFile.value === null) continue;
      const key = filename.slice(0, -5);
      const inserted = await tx
        .insert(kvStore)
        .values({ key, value: kvFile.value, updatedAt: new Date() })
        .onConflictDoNothing({ target: kvStore.key })
        .returning({ key: kvStore.key });
      summary.kvKeys += inserted.length;
    }

    if (readErrors === 0) {
      await tx.delete(kvStore).where(eq(kvStore.key, PARTIAL_FILES_KEY));
      await tx
        .insert(kvStore)
        .values({
          key: MARKER_KEY,
          value: { importedAt: new Date().toISOString() },
          updatedAt: new Date(),
        })
        .onConflictDoNothing({ target: kvStore.key });
    } else if (newlyImported.length > 0) {
      const merged = [...new Set([...alreadyImported, ...newlyImported])].sort();
      await tx
        .insert(kvStore)
        .values({
          key: PARTIAL_FILES_KEY,
          value: merged,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: kvStore.key,
          set: { value: merged, updatedAt: new Date() },
        });
    }
  });

  if (readErrors > 0) {
    log.warn(`legacy import left marker unset after ${readErrors} unreadable file(s)`);
  }
  if (droppedRecords > 0) {
    log.warn(`skipped ${droppedRecords} malformed legacy record(s) during import`);
  }
  if (files.length > 0) {
    log.info(
      `imported legacy JSON from ${dataDir}: kv=${summary.kvKeys}, activity=${summary.activity}, notifications=${summary.notifications}, thermostat=${summary.thermostatEvents}, solarDays=${summary.solarDays}, solarSamples=${summary.solarSamples}`,
    );
  }
  return summary;
}
