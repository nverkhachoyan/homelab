import { notInArray } from "drizzle-orm";
import type { HubDb } from "./db/client.js";
import { userAlertDismissals } from "./db/schema.js";
import { isUuid } from "./id.js";
import { createLogger } from "./logger.js";
import { alertKey } from "./push.js";
import type { Store } from "./store.js";
import type { HubAlert } from "./types.js";
import { WriteQueue } from "./write-queue.js";

const log = createLogger("alert-dismissals");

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
  private readonly db?: HubDb;
  private readonly writes = new WriteQueue(log);
  private pendingPrune = false;
  private pruneVersion = 0;

  constructor(
    private readonly store?: Store<Record<string, string[]>>,
    { now = Date.now, db }: { now?: () => number; db?: HubDb } = {},
  ) {
    this.db = db;
    this.saved = db ? {} : (store?.read() ?? {});
    this.now = now;
    this.startedAt = now();
  }

  async load(): Promise<void> {
    if (!this.db) return;
    const rows = await this.db.select().from(userAlertDismissals);
    this.saved = {};
    for (const row of rows) {
      this.saved[row.userId] ??= [];
      this.saved[row.userId].push(row.alertId);
    }
  }

  async flush(): Promise<void> {
    await this.writes.flush();
  }

  isDismissed(userId: string, id: string): boolean {
    return this.saved[userId]?.includes(id) ?? false;
  }

  dismiss(userId: string, id: string): void {
    if (this.isDismissed(userId, id)) return;
    this.saved = { ...this.saved, [userId]: [...(this.saved[userId] ?? []), id] };
    if (this.db) {
      if (!isUuid(userId)) return;
      const db = this.db;
      const dismissedAt = new Date(this.now());
      this.writes.enqueue(`saving alert dismissal for user "${userId}"`, async () => {
        await db
          .insert(userAlertDismissals)
          .values({ userId, alertId: id, dismissedAt })
          .onConflictDoNothing({
            target: [userAlertDismissals.userId, userAlertDismissals.alertId],
          });
      });
    } else {
      this.store?.write(this.saved);
    }
  }

  /** Makes room for the next time, given everything that is wrong now. */
  forgetResolved(current: readonly HubAlert[]): void {
    if (this.now() - this.startedAt < SETTLE_MS) return;
    const active = new Set(current.map(alertId));
    const hasResolved = Object.values(this.saved).some((ids) => ids.some((id) => !active.has(id)));
    if (!hasResolved && !this.pendingPrune) return;
    if (hasResolved) {
      this.saved = Object.fromEntries(
        Object.entries(this.saved)
          .map(([userId, ids]) => [userId, ids.filter((id) => active.has(id))] as const)
          .filter(([, ids]) => ids.length > 0),
      );
    }
    if (this.db) {
      const db = this.db;
      const activeIds = [...active];
      const version = ++this.pruneVersion;
      this.pendingPrune = true;
      this.writes.enqueue("forgetting resolved alert dismissals", async () => {
        if (activeIds.length === 0) {
          await db.delete(userAlertDismissals);
        } else {
          await db
            .delete(userAlertDismissals)
            .where(notInArray(userAlertDismissals.alertId, activeIds));
        }
        if (this.pruneVersion === version) this.pendingPrune = false;
      });
    } else if (hasResolved) {
      this.store?.write(this.saved);
    }
  }
}
