import { and, desc, eq, ilike, ne, notInArray, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { HubDb } from "./db/client.js";
import { activityEvents } from "./db/schema.js";
import { createLogger } from "./logger.js";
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

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export interface ActivityLogOptions {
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
  excludeSecurityCategory?: boolean;
  excludeSources?: readonly string[];
}

/**
 * Sources whose activity events are never suppressed by `muteActivity`.
 * Gate-lock actions remain auditable even if activity recording is toggled off.
 */
const UNMUTABLE_ACTIVITY_SOURCES: ReadonlySet<string> = new Set(["gate-lock"]);

/** Records an activity entry unless the source has activity muted. Gate-lock events are never muted. */
export function recordActivityIfEnabled(
  activity: Pick<ActivityLog, "record">,
  pluginSettings: { get(pluginId: string): { muteActivity: boolean } },
  source: string,
  entry: ActivityInput,
): ActivityEntry | null {
  if (!UNMUTABLE_ACTIVITY_SOURCES.has(source) && pluginSettings.get(source).muteActivity) {
    return null;
  }
  return activity.record(source, entry);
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
  private readonly db?: HubDb;
  private readonly onChange?: () => void;
  private readonly now: () => number;
  private readonly writes = new WriteQueue(log);

  constructor(options: ActivityLogOptions = {}) {
    this.db = options.db;
    this.onChange = options.onChange;
    this.now = options.now ?? Date.now;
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
    for (const entry of seeded) this.enqueueInsert(entry);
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
    this.enqueueInsert(entry);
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
        if (options.excludeSecurityCategory && entry.category === "security") return false;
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
    if (options.excludeSecurityCategory) {
      conditions.push(ne(activityEvents.category, "security"));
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
}
