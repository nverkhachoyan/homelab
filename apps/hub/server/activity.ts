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

const MAX_ACTIVITY_ENTRIES = 100;
const log = createLogger("activity");

const CATEGORIES = new Set<ActivityCategory>(["home", "security", "system", "notify"]);
const TONES = new Set<Tone>(["ok", "warn", "err", "muted"]);

export interface ActivityLogOptions {
  store?: Store<ActivityEntry[]>;
  onChange?: () => void;
  now?: () => number;
}

export interface ActivityListOptions {
  limit?: number;
  category?: ActivityCategory;
  source?: string;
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
  private readonly onChange?: () => void;
  private readonly now: () => number;

  constructor(options: ActivityLogOptions = {}) {
    this.store = options.store;
    this.onChange = options.onChange;
    this.now = options.now ?? Date.now;
    const saved = this.store?.read();
    if (Array.isArray(saved)) {
      this.entries = saved.filter(isValidEntry).slice(0, MAX_ACTIVITY_ENTRIES);
    }
  }

  /** Seeds an empty activity log with persisted notifications so the feed starts populated. */
  seedFromNotifications(notifications: readonly NotificationLogEntry[]): void {
    if (this.entries.length > 0 || notifications.length === 0) return;
    this.entries = notifications
      .slice(0, MAX_ACTIVITY_ENTRIES)
      .map((entry) => ({
        id: entry.id,
        ...notificationToActivity(entry),
      }))
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    this.persist();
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
    this.entries.length = Math.min(this.entries.length, MAX_ACTIVITY_ENTRIES);
    this.persist();
    this.onChange?.();
    return entry;
  }

  list(options: ActivityListOptions = {}): ActivityEntry[] {
    const limit = Math.max(1, Math.min(MAX_ACTIVITY_ENTRIES, options.limit ?? 50));
    return this.entries
      .filter((entry) => {
        if (options.category && entry.category !== options.category) return false;
        if (options.source && entry.source !== options.source) return false;
        return true;
      })
      .slice(0, limit)
      .map((entry) => ({ ...entry }));
  }

  private persist(): void {
    try {
      this.store?.write(this.entries);
    } catch (err) {
      log.warn(`could not persist activity log: ${errorMessage(err)}`);
    }
  }
}
