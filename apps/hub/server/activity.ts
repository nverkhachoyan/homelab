import { and, desc, eq, ilike, ne, notInArray, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { HubDb } from "./db/client.js";
import { activityEvents } from "./db/schema.js";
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
import { WriteQueue } from "./write-queue.js";

const MAX_MEMORY_ENTRIES = 100;
const MAX_DB_QUERY_LIMIT = 500;
const QUERY_FLUSH_TIMEOUT_MS = 2_000;
const log = createLogger("activity");

export const activityCategorySchema = z.enum(["home", "security", "system", "notify"]);
const CATEGORIES = new Set<ActivityCategory>(activityCategorySchema.options);
const TONES = new Set<Tone>(["ok", "warn", "err", "muted"]);

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export interface ActivityLogOptions {
  store?: Store<ActivityEntry[]>;
  db?: HubDb;
  onChange?: () => void;
  now?: () => number;
}

export interface ActivityListOptions {
  limit?: number;
  category?: ActivityCategory;
  source?: string;
  q?: string;
  excludeSystemCategory?: boolean;
  excludeSources?: readonly string[];
}

function rowToEntry(row: typeof activityEvents.$inferSelect): ActivityEntry {
  return {
    id: row.id,
    timestamp: row.occurredAt.toISOString(),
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

function notificationDetail(entry: NotificationLogEntry): string {
  if (entry.status === "sent") {
    const verb = entry.mode === "announce" ? "Announced" : "Spoke";
    return `${verb} on ${entry.device}${entry.reason ? ` (${entry.reason})` : ""}`;
  }
  const label = entry.status === "skipped" ? "Skipped" : "Failed";
  return `${label}${entry.reason ? `: ${entry.reason}` : ""}`;
}

const NOTIFICATION_TONE: Record<NotificationLogEntry["status"], Tone> = {
  sent: "ok",
  skipped: "muted",
  error: "err",
};

export function notificationToActivity(entry: NotificationLogEntry): Omit<ActivityEntry, "id"> {
  return {
    timestamp: entry.timestamp,
    source: entry.source,
    category: "notify",
    title: entry.message,
    detail: notificationDetail(entry),
    tone: NOTIFICATION_TONE[entry.status],
  };
}

export class ActivityLog {
  private entries: ActivityEntry[] = [];
  private readonly store?: Store<ActivityEntry[]>;
  private readonly db?: HubDb;
  private readonly onChange?: () => void;
  private readonly now: () => number;
  private readonly writes = new WriteQueue(log);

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
    const rows = await this.db
      .select()
      .from(activityEvents)
      .orderBy(desc(activityEvents.occurredAt), desc(activityEvents.id))
      .limit(MAX_MEMORY_ENTRIES);
    this.entries = rows.map(rowToEntry);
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
    const excluded = options.excludeSources?.length ? new Set(options.excludeSources) : undefined;
    return this.entries
      .filter((entry) => {
        if (options.excludeSystemCategory && entry.category === "system") return false;
        if (excluded?.has(entry.source)) return false;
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
    const q = options.q?.trim();
    if (q?.includes("\0") || options.source?.includes("\0")) return [];
    await this.writes.flush(QUERY_FLUSH_TIMEOUT_MS);
    const limit = Math.max(1, Math.min(MAX_DB_QUERY_LIMIT, options.limit ?? 100));
    const conditions: SQL[] = [];

    if (options.excludeSystemCategory) {
      conditions.push(ne(activityEvents.category, "system"));
    }
    if (options.excludeSources && options.excludeSources.length > 0) {
      conditions.push(notInArray(activityEvents.source, [...options.excludeSources]));
    }
    if (options.category) {
      conditions.push(eq(activityEvents.category, options.category));
    }
    if (options.source) {
      conditions.push(eq(activityEvents.source, options.source));
    }
    if (q) {
      const pattern = `%${escapeLike(q)}%`;
      const searchCond = or(
        ilike(activityEvents.title, pattern),
        ilike(activityEvents.detail, pattern),
      );
      if (searchCond) conditions.push(searchCond);
    }

    const rows = await this.db
      .select()
      .from(activityEvents)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(activityEvents.occurredAt), desc(activityEvents.id))
      .limit(limit);
    return rows.map(rowToEntry);
  }

  async flush(): Promise<void> {
    await this.writes.flush();
  }

  private enqueueInsert(entry: ActivityEntry): void {
    const db = this.db;
    if (!db) return;
    this.writes.enqueue("persisting activity entry", async () => {
      await db
        .insert(activityEvents)
        .values({
          id: entry.id,
          occurredAt: new Date(entry.timestamp),
          source: entry.source,
          category: entry.category,
          title: entry.title,
          detail: entry.detail ?? null,
          tone: entry.tone,
        })
        .onConflictDoNothing({ target: activityEvents.id });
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
