import type { SqlExecutor } from "./db/client.js";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";
import type { Store } from "./store.js";
import type {
  ActivityCategory,
  ActivityEntry,
  ActivityInput,
  NotificationLogEntry,
  Tone,
} from "./types.js";

const MAX_MEMORY_ENTRIES = 100;
const MAX_DB_QUERY_LIMIT = 500;
const log = createLogger("activity");

const CATEGORIES = new Set<ActivityCategory>(["home", "security", "system", "notify"]);
const TONES = new Set<Tone>(["ok", "warn", "err", "muted"]);

export interface ActivityLogOptions {
  store?: Store<ActivityEntry[]>;
  db?: SqlExecutor;
  onChange?: () => void;
  now?: () => number;
}

export interface ActivityListOptions {
  limit?: number;
  category?: ActivityCategory;
  source?: string;
  q?: string;
}

interface ActivityRow {
  id: string;
  occurred_at: Date | string;
  source: string;
  category: ActivityCategory;
  title: string;
  detail: string | null;
  tone: Tone;
}

function rowToEntry(row: ActivityRow): ActivityEntry {
  return {
    id: row.id,
    timestamp:
      row.occurred_at instanceof Date
        ? row.occurred_at.toISOString()
        : new Date(row.occurred_at).toISOString(),
    source: row.source,
    category: row.category,
    title: row.title,
    ...(row.detail ? { detail: row.detail } : {}),
    tone: row.tone,
  };
}

function isValidEntry(entry: unknown): entry is ActivityEntry {
  if (!entry || typeof entry !== "object") return false;
  const candidate = entry as Partial<ActivityEntry>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.timestamp === "string" &&
    typeof candidate.source === "string" &&
    typeof candidate.title === "string" &&
    typeof candidate.category === "string" &&
    CATEGORIES.has(candidate.category as ActivityCategory) &&
    typeof candidate.tone === "string" &&
    TONES.has(candidate.tone as Tone)
  );
}

export function notificationToActivity(entry: NotificationLogEntry): Omit<ActivityEntry, "id"> {
  const verb = entry.mode === "announce" ? "Announced" : "Spoke";
  const detail =
    entry.status === "sent"
      ? `${verb} on ${entry.device}${entry.reason ? ` (${entry.reason})` : ""}`
      : entry.status === "skipped"
        ? `Skipped${entry.reason ? `: ${entry.reason}` : ""}`
        : `Failed${entry.reason ? `: ${entry.reason}` : ""}`;
  const tone: Tone = entry.status === "error" ? "err" : entry.status === "skipped" ? "muted" : "ok";
  return {
    timestamp: entry.timestamp,
    source: entry.source,
    category: "notify",
    title: entry.message,
    detail,
    tone,
  };
}

export class ActivityLog {
  private entries: ActivityEntry[] = [];
  private readonly store?: Store<ActivityEntry[]>;
  private readonly db?: SqlExecutor;
  private readonly onChange?: () => void;
  private readonly now: () => number;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(options: ActivityLogOptions = {}) {
    this.store = options.store;
    this.db = options.db;
    this.onChange = options.onChange;
    this.now = options.now ?? Date.now;
    if (!this.db) {
      const saved = this.store?.read();
      if (Array.isArray(saved)) {
        this.entries = saved.filter(isValidEntry).slice(0, MAX_MEMORY_ENTRIES);
      }
    }
  }

  /** Preloads the latest entries from Postgres into the in-memory cache. */
  async load(): Promise<void> {
    if (!this.db) return;
    const res = await this.db.query<ActivityRow>(
      `
      SELECT id, occurred_at, source, category, title, detail, tone
      FROM activity_events
      ORDER BY occurred_at DESC
      LIMIT $1
      `,
      [MAX_MEMORY_ENTRIES],
    );
    this.entries = res.rows.map(rowToEntry);
  }

  /** Seeds an empty activity log with persisted notifications so the feed starts populated. */
  seedFromNotifications(notifications: readonly NotificationLogEntry[]): void {
    if (this.entries.length > 0 || notifications.length === 0) return;
    const seeded = notifications
      .slice(0, MAX_MEMORY_ENTRIES)
      .map((entry) => ({
        id: entry.id,
        ...notificationToActivity(entry),
      }))
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    this.entries = seeded;
    if (this.db) {
      for (const entry of seeded) this.enqueueInsert(entry);
    } else {
      this.persistFile();
    }
  }

  record(source: string, input: ActivityInput): ActivityEntry {
    const title = input.title.trim();
    const detail = input.detail?.trim() || undefined;
    const entry: ActivityEntry = {
      id: crypto.randomUUID(),
      timestamp: input.timestamp ?? new Date(this.now()).toISOString(),
      source,
      category: input.category,
      title,
      ...(detail ? { detail } : {}),
      tone: input.tone ?? "muted",
    };
    this.entries.unshift(entry);
    this.entries.length = Math.min(this.entries.length, MAX_MEMORY_ENTRIES);
    if (this.db) {
      this.enqueueInsert(entry);
    } else {
      this.persistFile();
    }
    this.onChange?.();
    return entry;
  }

  list(options: ActivityListOptions = {}): ActivityEntry[] {
    const limit = Math.max(1, Math.min(MAX_MEMORY_ENTRIES, options.limit ?? 50));
    const q = options.q?.trim().toLowerCase();
    return this.entries
      .filter((entry) => {
        if (options.category && entry.category !== options.category) return false;
        if (options.source && entry.source !== options.source) return false;
        if (q) {
          const hay = `${entry.title} ${entry.detail ?? ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .slice(0, limit)
      .map((entry) => ({ ...entry }));
  }

  /** Queries full history from Postgres when configured, or falls back to in-memory list(). */
  async query(options: ActivityListOptions = {}): Promise<ActivityEntry[]> {
    if (!this.db) return this.list(options);
    await this.flush();
    const limit = Math.max(1, Math.min(MAX_DB_QUERY_LIMIT, options.limit ?? 100));
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (options.category) {
      params.push(options.category);
      conditions.push(`category = $${params.length}`);
    }
    if (options.source) {
      params.push(options.source);
      conditions.push(`source = $${params.length}`);
    }
    const q = options.q?.trim();
    if (q) {
      params.push(`%${q}%`);
      conditions.push(
        `(title ILIKE $${params.length} OR COALESCE(detail, '') ILIKE $${params.length})`,
      );
    }

    params.push(limit);
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const res = await this.db.query<ActivityRow>(
      `
      SELECT id, occurred_at, source, category, title, detail, tone
      FROM activity_events
      ${where}
      ORDER BY occurred_at DESC
      LIMIT $${params.length}
      `,
      params,
    );
    return res.rows.map(rowToEntry);
  }

  async flush(): Promise<void> {
    await this.writeChain;
  }

  private enqueueInsert(entry: ActivityEntry): void {
    const db = this.db;
    if (!db) return;
    this.writeChain = this.writeChain
      .then(async () => {
        await db.query(
          `
          INSERT INTO activity_events (id, occurred_at, source, category, title, detail, tone)
          VALUES ($1, $2, $3, $4, $5, $6, $7)
          ON CONFLICT (id) DO NOTHING
          `,
          [
            entry.id,
            entry.timestamp,
            entry.source,
            entry.category,
            entry.title,
            entry.detail ?? null,
            entry.tone,
          ],
        );
      })
      .catch((err) => {
        log.warn(`could not persist activity entry: ${errorMessage(err)}`);
      });
  }

  private persistFile(): void {
    try {
      this.store?.write(this.entries);
    } catch (err) {
      log.warn(`could not persist activity log: ${errorMessage(err)}`);
    }
  }
}
