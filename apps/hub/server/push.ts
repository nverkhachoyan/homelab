import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";
import type { Store } from "./store.js";
import type { HubAlert } from "./types.js";

/** Grace window after startup so persisted alerts from slow-settling plugins are not re-sent. */
const DEFAULT_SETTLE_MS = 15 * 60_000;
const log = createLogger("push");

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

export interface AlertTransition {
  kind: "raised" | "resolved";
  alert: HubAlert;
}

/** Watches active hub alerts and forwards newly-raised alerts to mobile push once per transition. */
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
  private timer?: ReturnType<typeof setInterval>;
  private inFlight?: Promise<void>;

  constructor(
    private readonly collectAlerts: () => HubAlert[],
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
      if (!alert.quiet) {
        void this.pushToMobile?.(alert).catch((err: unknown) => {
          log.warn(`mobile push failed for ${alert.plugin}: ${errorMessage(err)}`);
        });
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
