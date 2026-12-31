import { notInArray } from "drizzle-orm";
import type { HubDb } from "./db/client.js";
import { userAlertDismissals } from "./db/schema.js";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";
import { alertKey } from "./push.js";
import type { Store } from "./store.js";
import type { HubAlert } from "./types.js";

const log = createLogger("alert-dismissals");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  private writeChain: Promise<void> = Promise.resolve();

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
    await this.writeChain;
  }

  isDismissed(userId: string, id: string): boolean {
    return this.saved[userId]?.includes(id) ?? false;
  }

  dismiss(userId: string, id: string): void {
    if (this.isDismissed(userId, id)) return;
    this.saved = { ...this.saved, [userId]: [...(this.saved[userId] ?? []), id] };
    if (this.db) {
      if (!UUID_RE.test(userId)) return;
      const db = this.db;
      const dismissedAt = new Date(this.now());
      this.writeChain = this.writeChain
        .then(async () => {
          await db
            .insert(userAlertDismissals)
            .values({ userId, alertId: id, dismissedAt })
            .onConflictDoNothing({
              target: [userAlertDismissals.userId, userAlertDismissals.alertId],
            });
        })
        .catch((err) => {
          log.warn(`failed saving alert dismissal for user "${userId}": ${errorMessage(err)}`);
        });
    } else {
      this.store?.write(this.saved);
    }
  }

  /** Makes room for the next time, given everything that is wrong now. */
  forgetResolved(current: readonly HubAlert[]): void {
    if (this.now() - this.startedAt < SETTLE_MS) return;
    const active = new Set(current.map(alertId));
    if (Object.values(this.saved).every((ids) => ids.every((id) => active.has(id)))) return;
    this.saved = Object.fromEntries(
      Object.entries(this.saved)
        .map(([userId, ids]) => [userId, ids.filter((id) => active.has(id))] as const)
        .filter(([, ids]) => ids.length > 0),
    );
    if (this.db) {
      const db = this.db;
      const activeIds = [...active];
      this.writeChain = this.writeChain
        .then(async () => {
          if (activeIds.length === 0) {
            await db.delete(userAlertDismissals);
          } else {
            await db
              .delete(userAlertDismissals)
              .where(notInArray(userAlertDismissals.alertId, activeIds));
          }
        })
        .catch((err) => {
          log.warn(`failed forgetting resolved alert dismissals: ${errorMessage(err)}`);
        });
    } else {
      this.store?.write(this.saved);
    }
  }
}
