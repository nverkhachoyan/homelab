import { and, eq, gt, sql } from "drizzle-orm";
import type { HubDb } from "./db/client.js";
import { userAlertSnoozes } from "./db/schema.js";
import { isUuid } from "./id.js";
import { createLogger } from "./logger.js";
import type { ActiveAlertSnooze } from "./types.js";
import { WriteQueue } from "./write-queue.js";

const log = createLogger("alert-snoozes");

interface Snooze {
  alertId: string;
  /** Empty for the whole alert, otherwise the one camera that is snoozed. */
  scope: string;
  until: number;
}

const keyOf = (alertId: string, scope: string) => JSON.stringify([alertId, scope]);
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** What each person does not want to hear about for a little while. */
export class AlertSnoozes {
  private readonly saved = new Map<string, Map<string, Snooze>>();
  private readonly now: () => number;
  private readonly db?: HubDb;
  private readonly writes = new WriteQueue(log);

  constructor({ now = Date.now, db }: { now?: () => number; db?: HubDb } = {}) {
    this.db = db;
    this.now = now;
  }

  async load(): Promise<void> {
    if (!this.db) return;
    const rows = await this.db
      .select()
      .from(userAlertSnoozes)
      .where(gt(userAlertSnoozes.snoozedUntil, new Date(this.now())));
    this.saved.clear();
    for (const { userId, alertId, scope, snoozedUntil } of rows) {
      this.remember(userId, { alertId, scope, until: snoozedUntil.getTime() });
    }
  }

  async flush(): Promise<void> {
    await this.writes.flush();
  }

  /** Starts a snooze, or replaces the one already running, however long that had left. */
  snooze(
    userId: string,
    alertId: string,
    durationMs: number,
    scope = "",
  ): { alertId: string; scope: string; snoozedUntil: string } {
    const now = this.now();
    const until = now + durationMs;
    const snoozedUntil = new Date(until);
    this.remember(userId, { alertId, scope, until });
    const db = this.db;
    if (db && isUuid(userId)) {
      this.writes.enqueue(`saving alert snooze for user "${userId}"`, async () => {
        await db
          .insert(userAlertSnoozes)
          .values({ userId, alertId, scope, snoozedUntil, updatedAt: new Date(now) })
          .onConflictDoUpdate({
            target: [userAlertSnoozes.userId, userAlertSnoozes.alertId, userAlertSnoozes.scope],
            set: {
              snoozedUntil: sql`excluded.snoozed_until`,
              updatedAt: sql`excluded.updated_at`,
            },
          });
      });
    }
    return { alertId, scope, snoozedUntil: snoozedUntil.toISOString() };
  }

  /** Ends exactly that snooze: clearing the whole alert leaves camera snoozes running. */
  clear(userId: string, alertId: string, scope = ""): void {
    this.saved.get(userId)?.delete(keyOf(alertId, scope));
    const db = this.db;
    if (db && isUuid(userId)) {
      this.writes.enqueue(`clearing alert snooze for user "${userId}"`, async () => {
        await db
          .delete(userAlertSnoozes)
          .where(
            and(
              eq(userAlertSnoozes.userId, userId),
              eq(userAlertSnoozes.alertId, alertId),
              eq(userAlertSnoozes.scope, scope),
            ),
          );
      });
    }
  }

  /** Whether the whole alert is snoozed, or the given camera of it. */
  isSnoozed(userId: string, alertId: string, scope?: string): boolean {
    return (
      this.isRunning(userId, alertId, "") ||
      (Boolean(scope) && this.isRunning(userId, alertId, scope as string))
    );
  }

  getActiveSnoozes(userId: string): ActiveAlertSnooze[] {
    const entries = [...(this.saved.get(userId)?.values() ?? [])];
    return entries
      .filter(({ alertId, scope }) => this.isRunning(userId, alertId, scope))
      .sort((a, b) => compare(a.alertId, b.alertId) || compare(a.scope, b.scope))
      .map(({ alertId, scope, until }) => ({
        alertId,
        ...(scope ? { scope } : {}),
        snoozedUntil: new Date(until).toISOString(),
      }));
  }

  private remember(userId: string, snooze: Snooze): void {
    let mine = this.saved.get(userId);
    if (!mine) {
      mine = new Map();
      this.saved.set(userId, mine);
    }
    mine.set(keyOf(snooze.alertId, snooze.scope), snooze);
  }

  /** Forgets a snooze that has run out. Its row is left for the database pruning. */
  private isRunning(userId: string, alertId: string, scope: string): boolean {
    const mine = this.saved.get(userId);
    const key = keyOf(alertId, scope);
    const entry = mine?.get(key);
    if (!entry) return false;
    if (entry.until > this.now()) return true;
    mine?.delete(key);
    return false;
  }
}
