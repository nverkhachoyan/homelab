import { sql } from "drizzle-orm";
import { errorMessage } from "../errors.js";
import { createLogger } from "../logger.js";
import type { Store } from "../store.js";
import type { HubDb } from "./client.js";
import { kvStore } from "./schema.js";

const log = createLogger("kv-store");

/**
 * Postgres-backed key-value store that preserves the synchronous Store<T> API.
 * Preloads all rows at startup into memory and serializes JSONB writes per key.
 */
export class PostgresKvStore {
  private readonly cache = new Map<string, unknown>();
  private readonly pending = new Map<string, Promise<void>>();

  constructor(private readonly db: HubDb) {}

  async preload(): Promise<void> {
    const rows = await this.db.select({ key: kvStore.key, value: kvStore.value }).from(kvStore);
    this.cache.clear();
    for (const row of rows) {
      this.cache.set(row.key, row.value);
    }
  }

  forKey<T>(key: string): Store<T> {
    return {
      read: () => {
        if (!this.cache.has(key)) return undefined;
        return structuredClone(this.cache.get(key)) as T;
      },
      write: (value) => {
        const snapshot = structuredClone(value);
        this.cache.set(key, snapshot);
        const prev = this.pending.get(key) ?? Promise.resolve();
        const next = prev
          .then(async () => {
            await this.db
              .insert(kvStore)
              .values({ key, value: snapshot, updatedAt: new Date() })
              .onConflictDoUpdate({
                target: kvStore.key,
                set: {
                  value: sql`excluded.value`,
                  updatedAt: sql`now()`,
                },
              });
          })
          .catch((err) => {
            log.warn(`failed saving key "${key}": ${errorMessage(err)}`);
          });
        this.pending.set(key, next);
      },
    };
  }

  async flush(): Promise<void> {
    await Promise.allSettled([...this.pending.values()]);
  }
}
