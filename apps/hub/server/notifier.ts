import { desc, notInArray } from "drizzle-orm";
import type { HubDb } from "./db/client.js";
import { notifications } from "./db/schema.js";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";
import type { Speaker } from "./plugin.js";
import type { PushSink } from "./push.js";
import type { Store } from "./store.js";
import type { NotificationLogEntry, NotifyRequest, NotifyResponse } from "./types.js";
import { WriteQueue } from "./write-queue.js";

const MAX_LOG_ENTRIES = 30;
const MAX_DB_QUERY_LIMIT = 200;
const QUERY_FLUSH_TIMEOUT_MS = 2_000;
const log = createLogger("notify");

export interface NotifierOptions {
  store?: Store<NotificationLogEntry[]>;
  db?: HubDb;
  push?: PushSink;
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
  private readonly push?: PushSink;
  private readonly onChange?: () => void;
  private readonly onRecord?: (entry: NotificationLogEntry) => void;
  private readonly writes = new WriteQueue(log);

  constructor(options: NotifierOptions = {}) {
    this.store = options.store;
    this.db = options.db;
    this.push = options.push;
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

  async send(request: NotifyRequest & { source: string }): Promise<NotifyResponse> {
    const { mode, message, source, urgent = false } = request;
    const canPush = urgent && Boolean(this.push);
    if (!this.speaker && !canPush) throw new Error("No enabled plugin can speak");

    const device = request.device?.trim() || this.speaker?.defaultDevice || "push";
    const entry = { mode, message, urgent, source, device };

    let speakerError: unknown;
    let speakerDelivered = false;
    if (this.speaker) {
      try {
        await this.speaker.speak(mode, message, device);
        speakerDelivered = true;
      } catch (err) {
        speakerError = err;
        log.error(`${source} ${mode} failed: ${errorMessage(err)}`);
      }
    }

    let pushError: unknown;
    let pushDelivered = false;
    if (canPush && this.push) {
      try {
        await this.push.send({ message, urgent, source });
        pushDelivered = true;
      } catch (err) {
        pushError = err;
        log.warn(`push delivery failed for ${source} ${mode}: ${errorMessage(err)}`);
      }
    }

    if (!speakerDelivered && !pushDelivered) {
      const err = speakerError ?? pushError;
      this.record({ ...entry, status: "error", reason: errorMessage(err) });
      throw err;
    }

    const reason =
      speakerError !== undefined
        ? `speaker failed (delivered via push): ${errorMessage(speakerError)}`
        : undefined;
    log.info(`sent ${mode}${urgent ? " (urgent)" : ""}: ${message}`);
    this.record({ ...entry, status: "sent", ...(reason ? { reason } : {}) });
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
