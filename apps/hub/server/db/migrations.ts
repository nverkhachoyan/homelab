import { createLogger } from "../logger.js";
import type { DbPool } from "./client.js";

const log = createLogger("db");

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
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

export async function runMigrations(
  db: DbPool,
  migrations: readonly Migration[] = MIGRATIONS,
): Promise<number[]> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const existing = await db.query<{ version: number }>(
    "SELECT version FROM schema_migrations ORDER BY version ASC",
  );
  const appliedSet = new Set(existing.rows.map((row) => Number(row.version)));
  const appliedNow: number[] = [];

  for (const migration of [...migrations].sort((a, b) => a.version - b.version)) {
    if (appliedSet.has(migration.version)) continue;
    await db.withTransaction(async (tx) => {
      await tx.query(migration.sql);
      await tx.query("INSERT INTO schema_migrations (version, name) VALUES ($1, $2)", [
        migration.version,
        migration.name,
      ]);
    });
    log.info(`applied migration ${migration.version}_${migration.name}`);
    appliedNow.push(migration.version);
  }

  return appliedNow;
}
