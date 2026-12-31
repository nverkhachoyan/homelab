import type { TestContext } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { runMigrations } from "./migrations.js";
import { schema } from "./schema.js";

export interface TestDbHandle {
  pg: PGlite;
  db: PgliteDatabase<typeof schema>;
  close(): Promise<void>;
}

export async function createTestDb(options: { migrate?: boolean } = {}): Promise<TestDbHandle> {
  const pg = await PGlite.create();
  const db = drizzle(pg, { schema });
  const close = () => pg.close();
  if (options.migrate !== false) {
    await runMigrations(db);
  }
  return { pg, db, close };
}

/** Creates an isolated in-memory PGlite database with Drizzle migrations applied. */
export async function openTestDb(
  t: TestContext,
  options: { migrate?: boolean } = {},
): Promise<TestDbHandle> {
  const handle = await createTestDb(options);
  t.after(handle.close);
  return handle;
}
