import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createLogger } from "../logger.js";
import type { HubDb } from "./client.js";
import type { schema } from "./schema.js";

const log = createLogger("db");

const MIGRATIONS_SCHEMA = "drizzle";
const MIGRATIONS_TABLE = "__drizzle_migrations";

export interface LegacyMigration {
  version: number;
  name: string;
  sql: string;
}

/** Legacy v1-v4 SQL migrations used only to finish pre-v4 databases before Drizzle baselining. */
export const LEGACY_MIGRATIONS: readonly LegacyMigration[] = [
  {
    version: 1,
    name: "users_and_sessions",
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        oidc_sub TEXT NOT NULL UNIQUE,
        email TEXT,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
        disabled_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
        token_hash TEXT PRIMARY KEY,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('cookie', 'bearer')),
        device_name TEXT,
        expires_at TIMESTAMPTZ NOT NULL,
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions (user_id);
      CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON sessions (expires_at);

      CREATE TABLE IF NOT EXISTS auth_handoff_codes (
        code_hash TEXT PRIMARY KEY,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        device_name TEXT,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS auth_handoff_codes_expires_at_idx ON auth_handoff_codes (expires_at);
    `,
  },
  {
    version: 2,
    name: "hub_state_and_history",
    sql: `
      CREATE TABLE IF NOT EXISTS kv_store (
        key TEXT PRIMARY KEY,
        value JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS activity_events (
        id TEXT PRIMARY KEY,
        occurred_at TIMESTAMPTZ NOT NULL,
        source TEXT NOT NULL,
        category TEXT NOT NULL CHECK (category IN ('home', 'security', 'system', 'notify')),
        title TEXT NOT NULL,
        detail TEXT,
        tone TEXT NOT NULL CHECK (tone IN ('ok', 'warn', 'err', 'muted'))
      );
      CREATE INDEX IF NOT EXISTS activity_events_occurred_at_idx
        ON activity_events (occurred_at DESC);
      CREATE INDEX IF NOT EXISTS activity_events_category_idx
        ON activity_events (category, occurred_at DESC);

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        sent_at TIMESTAMPTZ NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('speak', 'announce')),
        device TEXT NOT NULL,
        message TEXT NOT NULL,
        urgent BOOLEAN NOT NULL DEFAULT false,
        status TEXT NOT NULL CHECK (status IN ('sent', 'skipped', 'error')),
        reason TEXT,
        source TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS notifications_sent_at_idx
        ON notifications (sent_at DESC);

      CREATE TABLE IF NOT EXISTS thermostat_events (
        id BIGSERIAL PRIMARY KEY,
        occurred_at TIMESTAMPTZ NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('mode', 'target', 'action')),
        from_value TEXT NOT NULL,
        to_value TEXT NOT NULL,
        source TEXT,
        current_temp_f DOUBLE PRECISION,
        ran_seconds INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS thermostat_events_dedup_idx
        ON thermostat_events (occurred_at, kind, from_value, to_value);
      CREATE INDEX IF NOT EXISTS thermostat_events_occurred_at_idx
        ON thermostat_events (occurred_at DESC);

      CREATE TABLE IF NOT EXISTS solar_days (
        series TEXT NOT NULL CHECK (series IN ('sunpower', 'enphase', 'consumption')),
        day TEXT NOT NULL,
        start_kwh DOUBLE PRECISION NOT NULL,
        end_kwh DOUBLE PRECISION NOT NULL,
        complete BOOLEAN NOT NULL DEFAULT false,
        PRIMARY KEY (series, day)
      );

      CREATE TABLE IF NOT EXISTS solar_samples (
        sampled_at TIMESTAMPTZ PRIMARY KEY,
        production_kw DOUBLE PRECISION,
        production_kwh DOUBLE PRECISION,
        house_meter_kw DOUBLE PRECISION,
        house_meter_kwh DOUBLE PRECISION,
        consumption_kw DOUBLE PRECISION
      );
      CREATE INDEX IF NOT EXISTS solar_samples_sampled_at_idx
        ON solar_samples (sampled_at DESC);
    `,
  },
  {
    version: 3,
    name: "device_push_tokens",
    sql: `
      CREATE TABLE IF NOT EXISTS device_push_tokens (
        token TEXT PRIMARY KEY,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        platform TEXT NOT NULL CHECK (platform IN ('ios', 'android')),
        device_name TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS device_push_tokens_user_id_idx ON device_push_tokens (user_id);
      CREATE INDEX IF NOT EXISTS device_push_tokens_session_id_idx
        ON device_push_tokens (session_id);
    `,
  },
  {
    version: 4,
    name: "user_oidc_groups",
    sql: `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS oidc_groups TEXT[] NOT NULL DEFAULT '{}';
    `,
  },
];

export interface RunMigrationsOptions {
  migrationsFolder?: string;
}

export interface RunMigrationsResult {
  baselined: boolean;
  appliedCount: number;
}

function extractRows<Row>(result: unknown): Row[] {
  const rows = (result as { rows?: unknown })?.rows;
  return Array.isArray(rows) ? (rows as Row[]) : [];
}

export function resolveMigrationsFolder(): string {
  const candidates = [
    fileURLToPath(new URL("./migrations", import.meta.url)),
    fileURLToPath(new URL("../../../server/db/migrations", import.meta.url)),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "meta", "_journal.json"))) {
      return candidate;
    }
  }
  return candidates[0];
}

async function ensureDrizzleMigrationsTable(db: HubDb): Promise<void> {
  await db.execute(sql`CREATE SCHEMA IF NOT EXISTS ${sql.identifier(MIGRATIONS_SCHEMA)}`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS ${sql.identifier(MIGRATIONS_SCHEMA)}.${sql.identifier(MIGRATIONS_TABLE)} (
      id SERIAL PRIMARY KEY,
      hash text NOT NULL,
      created_at bigint
    )
  `);
}

async function countAppliedDrizzleMigrations(db: HubDb): Promise<number> {
  const rows = extractRows<{ count: string | number }>(
    await db.execute(
      sql`SELECT count(*) AS count FROM ${sql.identifier(MIGRATIONS_SCHEMA)}.${sql.identifier(MIGRATIONS_TABLE)}`,
    ),
  );
  return Number(rows[0]?.count ?? 0);
}

/**
 * Safely baselines an existing database that previously ran legacy `schema_migrations` v1-v4
 * by recording Drizzle's initial 0000 migration without recreating existing tables.
 */
async function baselineLegacySchemaIfNeeded(db: HubDb, migrationsFolder: string): Promise<boolean> {
  const existingDrizzleCount = await countAppliedDrizzleMigrations(db);
  if (existingDrizzleCount > 0) return false;

  const regRows = extractRows<{ tbl: string | null }>(
    await db.execute(sql`SELECT to_regclass('public.schema_migrations') AS tbl`),
  );
  if (!regRows[0]?.tbl) return false;

  const versionRows = extractRows<{ version: number | string }>(
    await db.execute(sql`SELECT version FROM public.schema_migrations ORDER BY version ASC`),
  );
  const appliedVersions = new Set(versionRows.map((row) => Number(row.version)));
  if (appliedVersions.size === 0) return false;

  const migrations = readMigrationFiles({ migrationsFolder });
  const initialMigration = migrations[0];
  if (!initialMigration) return false;

  await db.transaction(async (tx) => {
    for (const legacy of LEGACY_MIGRATIONS) {
      if (appliedVersions.has(legacy.version)) continue;
      // Split multi-statement SQL carefully for drivers that execute one statement per query.
      for (const stmt of legacy.sql
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean)) {
        await tx.execute(sql.raw(stmt));
      }
      await tx.execute(
        sql`INSERT INTO public.schema_migrations (version, name) VALUES (${legacy.version}, ${legacy.name}) ON CONFLICT (version) DO NOTHING`,
      );
    }

    await tx.execute(
      sql`INSERT INTO ${sql.identifier(MIGRATIONS_SCHEMA)}.${sql.identifier(MIGRATIONS_TABLE)} ("hash", "created_at") VALUES (${initialMigration.hash}, ${initialMigration.folderMillis})`,
    );
  });

  log.info("baselined existing schema_migrations v1-v4 into Drizzle initial migration");
  return true;
}

export async function runMigrations(
  db: HubDb,
  options: RunMigrationsOptions = {},
): Promise<RunMigrationsResult> {
  const migrationsFolder = options.migrationsFolder ?? resolveMigrationsFolder();
  await ensureDrizzleMigrationsTable(db);
  const baselined = await baselineLegacySchemaIfNeeded(db, migrationsFolder);
  const before = await countAppliedDrizzleMigrations(db);
  await migrate(db as NodePgDatabase<typeof schema>, { migrationsFolder });
  const after = await countAppliedDrizzleMigrations(db);
  const appliedCount = Math.max(0, after - before);
  if (appliedCount > 0) {
    log.info(`applied ${appliedCount} Drizzle migration${appliedCount === 1 ? "" : "s"}`);
  }
  return { baselined, appliedCount };
}
