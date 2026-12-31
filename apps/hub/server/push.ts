import type { PushConfig } from "./config.js";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";
import type { Store } from "./store.js";
import type { HubAlert } from "./types.js";

export type { PushConfig };

const TIMEOUT_MS = 10_000;
/** Grace window after startup so persisted alerts from slow-settling plugins are not re-sent. */
const DEFAULT_SETTLE_MS = 15 * 60_000;
const log = createLogger("push");

export interface PushMessage {
  title?: string;
  message: string;
  urgent: boolean;
  source: string;
}

export interface PushSink {
  send(payload: PushMessage): Promise<void>;
}

/** RFC 2047 UTF-8 encoding for ntfy headers containing non-ASCII characters. */
function encodeHeader(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ").trim();
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

/** Normalizes changing countdowns, percentages and amounts so recurring alerts do not re-push every tick. */
export function alertKey({ plugin, message }: HubAlert): string {
  const normalized = message
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, "<date>")
    .replace(/\b\d+\s+days?\b/g, "<days>")
    .replace(/\b\d+%/g, "<pct>")
    .replace(/\b\d+(\.\d+)?\s?(kW|GB)\b/g, "<amount>")
    .replace(/\s+/g, " ")
    .trim();
  return `${plugin}:${normalized}`;
}

export function createPushSink(config: PushConfig, fetchImpl: typeof fetch = fetch): PushSink {
  return {
    async send(payload) {
      if (config.type === "ntfy") {
        const headers: Record<string, string> = {
          Title: encodeHeader(payload.title || config.title),
          Priority: payload.urgent ? "high" : "default",
          Tags: payload.urgent ? "warning" : "bell",
        };
        if (config.token) headers.Authorization = `Bearer ${config.token}`;
        const response = await fetchImpl(config.url, {
          method: "POST",
          headers,
          body: payload.message,
          redirect: "error",
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!response.ok) throw new Error(`ntfy returned HTTP ${response.status}`);
        return;
      }

      const headers: Record<string, string> = {
        "content-type": "application/json",
        ...config.headers,
      };
      if (config.token) headers.Authorization = `Bearer ${config.token}`;
      const response = await fetchImpl(config.url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          title: payload.title ?? "Homelab Hub",
          message: payload.message,
          urgent: payload.urgent,
          source: payload.source,
          timestamp: new Date().toISOString(),
        }),
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`webhook returned HTTP ${response.status}`);
    },
  };
}

export interface AlertTransition {
  kind: "raised" | "resolved";
  alert: HubAlert;
}

/** Watches active hub alerts and forwards newly-raised alerts to the push sink once per transition. */
export class AlertWatcher {
  private readonly active: Set<string>;
  private readonly restoredUnseen: Set<string>;
  private readonly activeAlerts = new Map<string, HubAlert>();
  private readonly intervalMs: number;
  private readonly settleMs: number;
  private readonly now: () => number;
  private readonly startedAt: number;
  private readonly store?: Store<string[]>;
  private readonly onTransition?: (transition: AlertTransition) => void;
  private readonly pushToMobile?: (alert: HubAlert) => Promise<void>;
  /** Keeps retries of a failed sink from repeating the mobile push. */
  private readonly mobilePushed = new Set<string>();
  private timer?: ReturnType<typeof setInterval>;
  private inFlight?: Promise<void>;

  constructor(
    private readonly collectAlerts: () => HubAlert[],
    private readonly sink: PushSink | undefined,
    private readonly title: string,
    options: {
      intervalMs?: number;
      settleMs?: number;
      now?: () => number;
      store?: Store<string[]>;
      onTransition?: (transition: AlertTransition) => void;
      pushToMobile?: (alert: HubAlert) => Promise<void>;
    } = {},
  ) {
    this.intervalMs = options.intervalMs ?? 60_000;
    this.settleMs = options.settleMs ?? DEFAULT_SETTLE_MS;
    this.now = options.now ?? Date.now;
    this.startedAt = this.now();
    this.store = options.store;
    this.onTransition = options.onTransition;
    this.pushToMobile = options.pushToMobile;
    const saved = this.store?.read();
    this.active = new Set(
      Array.isArray(saved) ? saved.filter((item): item is string => typeof item === "string") : [],
    );
    this.restoredUnseen = new Set(this.active);
  }

  start(): void {
    this.timer = setInterval(() => void this.check(), this.intervalMs);
    this.timer.unref?.();
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.timer = undefined;
    await this.inFlight?.catch(() => {});
  }

  async check(): Promise<void> {
    if (this.inFlight) return;
    const run = this.runCheck();
    this.inFlight = run;
    try {
      await run;
    } finally {
      if (this.inFlight === run) this.inFlight = undefined;
    }
  }

  private async runCheck(): Promise<void> {
    let current: HubAlert[];
    try {
      current = this.collectAlerts();
    } catch (err) {
      log.warn(`collecting alerts failed: ${errorMessage(err)}`);
      return;
    }

    const currentKeys = new Set(current.map(alertKey));
    const settled = this.now() - this.startedAt >= this.settleMs;
    if (settled) this.restoredUnseen.clear();
    let changed = false;

    for (const key of currentKeys) {
      this.restoredUnseen.delete(key);
    }

    for (const key of this.mobilePushed) {
      if (!currentKeys.has(key)) this.mobilePushed.delete(key);
    }

    for (const key of [...this.active]) {
      if (!currentKeys.has(key)) {
        if (!settled && this.restoredUnseen.has(key)) continue;
        this.active.delete(key);
        const previous = this.activeAlerts.get(key);
        this.activeAlerts.delete(key);
        if (previous) this.onTransition?.({ kind: "resolved", alert: previous });
        changed = true;
      }
    }

    for (const alert of current) {
      const key = alertKey(alert);
      this.activeAlerts.set(key, alert);
      if (this.active.has(key)) continue;
      this.active.add(key);
      changed = true;
      if (!alert.quiet && !this.mobilePushed.has(key)) {
        this.mobilePushed.add(key);
        void this.pushToMobile?.(alert).catch((err: unknown) => {
          log.warn(`mobile push failed for ${alert.plugin}: ${errorMessage(err)}`);
        });
      }
      if (this.sink && !alert.quiet) {
        try {
          await this.sink.send({
            title: `${this.title}: ${alert.plugin}`,
            message: alert.message,
            urgent: true,
            source: alert.plugin,
          });
        } catch (err) {
          // Allow retry on the next tick if delivery failed.
          this.active.delete(key);
          this.activeAlerts.delete(key);
          changed = true;
          log.warn(`failed to push alert from ${alert.plugin}: ${errorMessage(err)}`);
          continue;
        }
      }
      this.onTransition?.({ kind: "raised", alert });
    }

    if (changed) this.persist();
  }

  private persist(): void {
    try {
      this.store?.write([...this.active]);
    } catch (err) {
      log.warn(`could not persist active alerts: ${errorMessage(err)}`);
    }
  }
}
