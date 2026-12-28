import { errorMessage } from "../errors.js";
import { createLogger } from "../logger.js";
import type { Store } from "../store.js";
import type { SqlExecutor } from "./client.js";

const log = createLogger("kv-store");

/**
 * Postgres-backed key-value store that preserves the synchronous Store<T> API.
 * Preloads all rows at startup into memory and serializes JSONB writes per key.
 */
export class PostgresKvStore {
  private readonly cache = new Map<string, unknown>();
  private readonly pending = new Map<string, Promise<void>>();

  constructor(private readonly db: SqlExecutor) {}

  async preload(): Promise<void> {
    const result = await this.db.query<{ key: string; value: unknown }>(
      "SELECT key, value FROM kv_store",
    );
    this.cache.clear();
    for (const row of result.rows) {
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
        const serialized = JSON.stringify(snapshot);
        const prev = this.pending.get(key) ?? Promise.resolve();
        const next = prev
          .then(async () => {
            await this.db.query(
              `
              INSERT INTO kv_store (key, value, updated_at)
              VALUES ($1, $2::jsonb, now())
              ON CONFLICT (key) DO UPDATE SET
                value = EXCLUDED.value,
                updated_at = now()
              `,
              [key, serialized],
            );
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
