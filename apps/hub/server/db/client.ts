import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import pg from "pg";
import { errorMessage } from "../errors.js";
import { createLogger } from "../logger.js";
import { schema } from "./schema.js";

const log = createLogger("db");
const STARTUP_ADVISORY_LOCK_KEY = 728_194_031;

export type HubDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface HubDbClient {
  db: NodePgDatabase<typeof schema>;
  pool: pg.Pool;
  close(): Promise<void>;
}

export function createDbClient(connectionString: string): HubDbClient {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
    statement_timeout: 14_000,
    keepAlive: true,
  });
  pool.on("error", (err) => {
    log.warn(`idle database client error: ${errorMessage(err)}`);
  });
  const db = drizzle(pool, { schema });
  return {
    db,
    pool,
    async close() {
      await pool.end();
    },
  };
}

/**
 * Runs startup schema/data steps under a session-level PostgreSQL advisory lock on one dedicated
 * client with `statement_timeout` disabled so concurrent starts serialize and slow DDL cannot abort.
 */
export async function withStartupLock<T>(
  pool: pg.Pool,
  fn: (db: NodePgDatabase<typeof schema>) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let locked = false;
  try {
    await client.query("SET statement_timeout = 0");
    await client.query("SELECT pg_advisory_lock($1)", [STARTUP_ADVISORY_LOCK_KEY]);
    locked = true;
    const db = drizzle(client, { schema });
    return await fn(db);
  } finally {
    if (locked) {
      await client
        .query("SELECT pg_advisory_unlock($1)", [STARTUP_ADVISORY_LOCK_KEY])
        .catch((err) => log.warn(`could not release startup lock: ${errorMessage(err)}`));
    }
    await client.query("RESET statement_timeout").catch(() => {});
    client.release();
  }
}
