import type { SqlExecutor } from "./db/client.js";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";
import type { Speaker } from "./plugin.js";
import type { PushSink } from "./push.js";
import { isInQuietHours } from "./quiet-hours.js";
import type { Store } from "./store.js";
import type { NotificationLogEntry, NotifyRequest, NotifyResponse } from "./types.js";

const MAX_LOG_ENTRIES = 30;
const MAX_DB_QUERY_LIMIT = 200;
const log = createLogger("notify");

export interface NotifierOptions {
  store?: Store<NotificationLogEntry[]>;
  db?: SqlExecutor;
  push?: PushSink;
  onChange?: () => void;
  onRecord?: (entry: NotificationLogEntry) => void;
}

interface NotificationRow {
  id: string;
  sent_at: Date | string;
  mode: NotificationLogEntry["mode"];
  device: string;
  message: string;
  urgent: boolean;
  status: NotificationLogEntry["status"];
  reason: string | null;
  source: string;
}

function rowToNotification(row: NotificationRow): NotificationLogEntry {
  return {
    id: row.id,
    timestamp:
      row.sent_at instanceof Date ? row.sent_at.toISOString() : new Date(row.sent_at).toISOString(),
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
  private readonly db?: SqlExecutor;
  private readonly push?: PushSink;
  private readonly onChange?: () => void;
  private readonly onRecord?: (entry: NotificationLogEntry) => void;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly quietHours: string,
    options: NotifierOptions = {},
  ) {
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
    const res = await this.db.query<NotificationRow>(
      `
      SELECT id, sent_at, mode, device, message, urgent, status, reason, source
      FROM notifications
      ORDER BY sent_at DESC
      LIMIT $1
      `,
      [MAX_LOG_ENTRIES],
    );
    this.entries = res.rows.map(rowToNotification);
  }

  getLog(): NotificationLogEntry[] {
    return [...this.entries];
  }

  async query(limit = MAX_LOG_ENTRIES): Promise<NotificationLogEntry[]> {
    if (!this.db) return this.getLog().slice(0, Math.max(1, limit));
    await this.flush();
    const clamped = Math.max(1, Math.min(MAX_DB_QUERY_LIMIT, limit));
    const res = await this.db.query<NotificationRow>(
      `
      SELECT id, sent_at, mode, device, message, urgent, status, reason, source
      FROM notifications
      ORDER BY sent_at DESC
      LIMIT $1
      `,
      [clamped],
    );
    return res.rows.map(rowToNotification);
  }

  async flush(): Promise<void> {
    await this.writeChain;
  }

  async send(request: NotifyRequest & { source: string }): Promise<NotifyResponse> {
    const { mode, message, source, urgent = false } = request;
    const canPush = urgent && Boolean(this.push);
    if (!this.speaker && !canPush) throw new Error("No enabled plugin can speak");

    const device = request.device?.trim() || this.speaker?.defaultDevice || "push";
    const entry = { mode, message, urgent, source, device };

    if (!urgent && isInQuietHours(this.quietHours)) {
      const reason = `quiet hours (${this.quietHours}); set urgent to override`;
      log.info(`skipped (quiet hours) ${mode}: ${message}`);
      this.record({ ...entry, status: "skipped", reason });
      return { status: "skipped", reason };
    }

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
      this.writeChain = this.writeChain
        .then(async () => {
          await db.query(
            `
            INSERT INTO notifications
              (id, sent_at, mode, device, message, urgent, status, reason, source)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            ON CONFLICT (id) DO NOTHING
            `,
            [
              saved.id,
              saved.timestamp,
              saved.mode,
              saved.device,
              saved.message,
              saved.urgent,
              saved.status,
              saved.reason ?? null,
              saved.source,
            ],
          );
        })
        .catch((err) => {
          log.warn(`could not persist notification: ${errorMessage(err)}`);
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
