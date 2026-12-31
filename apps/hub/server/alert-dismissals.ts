import { alertKey } from "./push.js";
import type { Store } from "./store.js";
import type { HubAlert } from "./types.js";

/** Plugins need a while after a start to find out again what is wrong. */
const SETTLE_MS = 15 * 60_000;

/** The same for as long as a problem lasts, even while the numbers in its text change. */
export function alertId(alert: HubAlert): string {
  return alert.since ? `${alertKey(alert)}@${alert.since}` : alertKey(alert);
}

/** What each person does not want to see any more, until it happens again. */
export class AlertDismissals {
  private saved: Record<string, string[]>;
  private readonly now: () => number;
  private readonly startedAt: number;

  constructor(
    private readonly store?: Store<Record<string, string[]>>,
    { now = Date.now }: { now?: () => number } = {},
  ) {
    this.saved = store?.read() ?? {};
    this.now = now;
    this.startedAt = now();
  }

  isDismissed(userId: string, id: string): boolean {
    return this.saved[userId]?.includes(id) ?? false;
  }

  dismiss(userId: string, id: string): void {
    if (this.isDismissed(userId, id)) return;
    this.save({ ...this.saved, [userId]: [...(this.saved[userId] ?? []), id] });
  }

  /** Makes room for the next time, given everything that is wrong now. */
  forgetResolved(current: readonly HubAlert[]): void {
    if (this.now() - this.startedAt < SETTLE_MS) return;
    const active = new Set(current.map(alertId));
    if (Object.values(this.saved).every((ids) => ids.every((id) => active.has(id)))) return;
    this.save(
      Object.fromEntries(
        Object.entries(this.saved)
          .map(([userId, ids]) => [userId, ids.filter((id) => active.has(id))] as const)
          .filter(([, ids]) => ids.length > 0),
      ),
    );
  }

  private save(next: Record<string, string[]>): void {
    this.saved = next;
    this.store?.write(next);
  }
}
