import { sql } from "drizzle-orm";
import { z } from "zod";
import type { HubDb } from "./db/client.js";
import { userAlertPreferences } from "./db/schema.js";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";
import type { Store } from "./store.js";
import type { AlertSettings, PhoneAlert } from "./types.js";

const log = createLogger("phone-alerts");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Plugins name their own alerts, so the plugin is part of the id that choices are saved under. */
export const phoneAlertId = (pluginId: string, alert: string) => `${pluginId}/${alert}`;

export const URGENT_PROBLEMS = "problems/urgent";
export const OTHER_PROBLEMS = "problems/other";

/** Raised by the hub itself, and only for admins. */
export const PROBLEM_ALERTS: readonly PhoneAlert[] = [
  {
    id: URGENT_PROBLEMS,
    title: "Urgent",
    detail: "The power is out, or its backup battery is running low",
  },
  {
    id: OTHER_PROBLEMS,
    title: "Everything else",
    detail: "Low oil, late backups, devices that are offline",
  },
];

/** Whether to get each alert, by its id. */
export const alertChoicesSchema = z.record(z.string(), z.boolean());
type AlertChoices = z.output<typeof alertChoicesSchema>;

/** What each person wants to hear about on their phones. Everything, until they turn it off. */
export class PhoneAlerts {
  private saved: Record<string, AlertChoices>;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly store?: Store<Record<string, AlertChoices>>,
    private readonly db?: HubDb,
  ) {
    this.saved = db ? {} : (store?.read() ?? {});
  }

  async load(): Promise<void> {
    if (!this.db) return;
    const rows = await this.db.select().from(userAlertPreferences);
    this.saved = {};
    for (const row of rows) {
      this.saved[row.userId] ??= {};
      this.saved[row.userId][row.alertId] = row.enabled;
    }
  }

  async flush(): Promise<void> {
    await this.writeChain;
  }

  getSettings(userId: string, offered: readonly PhoneAlert[]): AlertSettings {
    return {
      alerts: offered.map((alert) => ({ ...alert, enabled: this.isWanted(userId, alert.id) })),
    };
  }

  update(userId: string, choices: AlertChoices): void {
    this.saved = { ...this.saved, [userId]: { ...this.saved[userId], ...choices } };
    if (this.db) {
      if (!UUID_RE.test(userId)) return;
      const entries = Object.entries(choices);
      if (entries.length === 0) return;
      const db = this.db;
      this.writeChain = this.writeChain
        .then(async () => {
          for (const [alertId, enabled] of entries) {
            await db
              .insert(userAlertPreferences)
              .values({ userId, alertId, enabled })
              .onConflictDoUpdate({
                target: [userAlertPreferences.userId, userAlertPreferences.alertId],
                set: {
                  enabled: sql`excluded.enabled`,
                  updatedAt: sql`now()`,
                },
              });
          }
        })
        .catch((err) => {
          log.warn(`failed saving alert preferences for user "${userId}": ${errorMessage(err)}`);
        });
    } else {
      this.store?.write(this.saved);
    }
  }

  isWanted(userId: string, alertId: string): boolean {
    return this.saved[userId]?.[alertId] ?? true;
  }
}
