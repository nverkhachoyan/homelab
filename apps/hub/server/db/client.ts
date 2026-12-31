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
 * Runs startup schema/data steps under a session-level PostgreSQL advisory lock on a dedicated
 * `pg.Client` without `query_timeout` or `statement_timeout`, always closing the connection on exit
 * so the advisory lock can never leak back into the runtime pool.
 */
export async function withStartupLock<T>(
  connectionString: string,
  fn: (db: NodePgDatabase<typeof schema>) => Promise<T>,
  createClient: (config: pg.ClientConfig) => Pick<pg.Client, "connect" | "query" | "end" | "on"> = (
    config,
  ) => new pg.Client(config),
): Promise<T> {
  const client = createClient({
    connectionString,
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
  });
  client.on("error", (err) => {
    log.warn(`startup database client error: ${errorMessage(err)}`);
  });
  await client.connect();
  let locked = false;
  try {
    await client.query("SELECT pg_advisory_lock($1)", [STARTUP_ADVISORY_LOCK_KEY]);
    locked = true;
    const db = drizzle(client as pg.Client, { schema });
    return await fn(db);
  } finally {
    if (locked) {
      await client
        .query("SELECT pg_advisory_unlock($1)", [STARTUP_ADVISORY_LOCK_KEY])
        .catch((err) => log.warn(`could not release startup lock: ${errorMessage(err)}`));
    }
    await client
      .end()
      .catch((err) => log.warn(`could not close startup client: ${errorMessage(err)}`));
  }
}
