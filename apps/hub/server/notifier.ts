import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";
import type { Speaker } from "./plugin.js";
import type { PushSink } from "./push.js";
import { isInQuietHours } from "./quiet-hours.js";
import type { Store } from "./store.js";
import type { NotificationLogEntry, NotifyRequest, NotifyResponse } from "./types.js";

const MAX_LOG_ENTRIES = 30;
const log = createLogger("notify");

export interface NotifierOptions {
  store?: Store<NotificationLogEntry[]>;
  push?: PushSink;
  onChange?: () => void;
  onRecord?: (entry: NotificationLogEntry) => void;
}

export class Notifier {
  speaker?: Speaker;
  private entries: NotificationLogEntry[] = [];
  private readonly store?: Store<NotificationLogEntry[]>;
  private readonly push?: PushSink;
  private readonly onChange?: () => void;
  private readonly onRecord?: (entry: NotificationLogEntry) => void;

  constructor(
    private readonly quietHours: string,
    options: NotifierOptions = {},
  ) {
    this.store = options.store;
    this.push = options.push;
    this.onChange = options.onChange;
    this.onRecord = options.onRecord;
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

  getLog(): NotificationLogEntry[] {
    return [...this.entries];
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
    try {
      this.store?.write(this.entries);
    } catch (err) {
      log.warn(`could not persist notification log: ${errorMessage(err)}`);
    }
    this.onRecord?.(saved);
    this.onChange?.();
  }
}
