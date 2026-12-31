import { desc, notInArray } from "drizzle-orm";
import type { HubDb } from "./db/client.js";
import { notifications } from "./db/schema.js";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";
import type { Speaker } from "./plugin.js";
import type { Store } from "./store.js";
import type { NotificationLogEntry, NotifyRequest, NotifyResponse } from "./types.js";
import { WriteQueue } from "./write-queue.js";

const MAX_LOG_ENTRIES = 30;
const MAX_DB_QUERY_LIMIT = 200;
const QUERY_FLUSH_TIMEOUT_MS = 2_000;
const DEFAULT_SPEAKER_TIMEOUT_MS = 15_000;
const log = createLogger("notify");

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  if (timeoutMs <= 0) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      timer.unref?.();
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export interface NotifierOptions {
  store?: Store<NotificationLogEntry[]>;
  db?: HubDb;
  speakerTimeoutMs?: number;
  onChange?: () => void;
  onRecord?: (entry: NotificationLogEntry) => void;
}

function rowToNotification(row: typeof notifications.$inferSelect): NotificationLogEntry {
  return {
    id: row.id,
    timestamp: row.sentAt.toISOString(),
    mode: row.mode,
    device: row.device,
    message: row.message,
    urgent: row.urgent,
    status: row.status,
    ...(row.reason ? { reason: row.reason } : {}),
    source: row.source,
  };
}

export class Notifier {
  speaker?: Speaker;
  private entries: NotificationLogEntry[] = [];
  private readonly store?: Store<NotificationLogEntry[]>;
  private readonly db?: HubDb;
  private readonly speakerTimeoutMs: number;
  private readonly onChange?: () => void;
  private readonly onRecord?: (entry: NotificationLogEntry) => void;
  private readonly writes = new WriteQueue(log);

  constructor(options: NotifierOptions = {}) {
    this.store = options.store;
    this.db = options.db;
    this.speakerTimeoutMs = options.speakerTimeoutMs ?? DEFAULT_SPEAKER_TIMEOUT_MS;
    this.onChange = options.onChange;
    this.onRecord = options.onRecord;
    if (!this.db) {
      const saved = this.store?.read();
      if (Array.isArray(saved)) {
        this.entries = saved
          .filter(
            (entry): entry is NotificationLogEntry =>
              Boolean(entry) && typeof entry === "object" && typeof entry.message === "string",
          )
          .slice(0, MAX_LOG_ENTRIES);
      }
    }
  }

  /** Preloads the latest notification entries from Postgres. */
  async load(): Promise<void> {
    if (!this.db) return;
    const rows = await this.db
      .select()
      .from(notifications)
      .orderBy(desc(notifications.sentAt), desc(notifications.id))
      .limit(MAX_LOG_ENTRIES);
    this.entries = rows.map(rowToNotification);
  }

  getLog(): NotificationLogEntry[] {
    return [...this.entries];
  }

  async query(
    limit = MAX_LOG_ENTRIES,
    options: { excludeSources?: readonly string[] } = {},
  ): Promise<NotificationLogEntry[]> {
    const excluded = options.excludeSources?.length ? new Set(options.excludeSources) : undefined;
    if (!this.db) {
      const list = excluded
        ? this.entries.filter((entry) => !excluded.has(entry.source))
        : this.entries;
      return list.slice(0, Math.max(1, limit)).map((entry) => ({ ...entry }));
    }
    await this.writes.flush(QUERY_FLUSH_TIMEOUT_MS);
    const clamped = Math.max(1, Math.min(MAX_DB_QUERY_LIMIT, limit));
    const rows = await this.db
      .select()
      .from(notifications)
      .where(excluded ? notInArray(notifications.source, [...excluded]) : undefined)
      .orderBy(desc(notifications.sentAt), desc(notifications.id))
      .limit(clamped);
    return rows.map(rowToNotification);
  }

  async flush(): Promise<void> {
    await this.writes.flush();
  }

  async send(
    request: NotifyRequest & { source: string; skipSpeaker?: boolean },
  ): Promise<NotifyResponse> {
    const { mode, message, source, urgent = false, skipSpeaker = false } = request;

    if (skipSpeaker) {
      const device = request.device?.trim() || this.speaker?.defaultDevice || "speaker";
      this.record({
        mode,
        message,
        urgent,
        source,
        device,
        status: "skipped",
        reason: "voice muted",
      });
      return { status: "skipped" };
    }
    if (!this.speaker) throw new Error("No enabled plugin can speak");

    const device = request.device?.trim() || this.speaker.defaultDevice;
    const entry = { mode, message, urgent, source, device };

    try {
      await withTimeout(
        this.speaker.speak(mode, message, device),
        this.speakerTimeoutMs,
        `speaker timed out after ${this.speakerTimeoutMs}ms`,
      );
    } catch (err) {
      log.error(`${source} ${mode} failed: ${errorMessage(err)}`);
      this.record({ ...entry, status: "error", reason: errorMessage(err) });
      throw err;
    }

    log.info(`sent ${mode}${urgent ? " (urgent)" : ""}: ${message}`);
    this.record({ ...entry, status: "sent" });
    return { status: "sent" };
  }

  private record(entry: Omit<NotificationLogEntry, "id" | "timestamp">): void {
    const saved: NotificationLogEntry = {
      ...entry,
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
    };
    this.entries.unshift(saved);
    this.entries.length = Math.min(this.entries.length, MAX_LOG_ENTRIES);
    if (this.db) {
      const db = this.db;
      this.writes.enqueue("persisting notification", async () => {
        await db
          .insert(notifications)
          .values({
            id: saved.id,
            sentAt: new Date(saved.timestamp),
            mode: saved.mode,
            device: saved.device,
            message: saved.message,
            urgent: saved.urgent,
            status: saved.status,
            reason: saved.reason ?? null,
            source: saved.source,
          })
          .onConflictDoNothing({ target: notifications.id });
      });
    } else {
      try {
        this.store?.write(this.entries);
      } catch (err) {
        log.warn(`could not persist notification log: ${errorMessage(err)}`);
      }
    }
    this.onRecord?.(saved);
    this.onChange?.();
  }
}
