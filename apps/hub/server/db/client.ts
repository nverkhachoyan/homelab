import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import pg from "pg";
import { errorMessage } from "../errors.js";
import { createLogger } from "../logger.js";
import { schema } from "./schema.js";

const log = createLogger("db");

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
