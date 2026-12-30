import { z } from "zod";
import type { Store } from "./store.js";
import type { AlertSettings, PhoneAlert } from "./types.js";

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

  constructor(private readonly store?: Store<Record<string, AlertChoices>>) {
    this.saved = store?.read() ?? {};
  }

  getSettings(userId: string, offered: readonly PhoneAlert[]): AlertSettings {
    return {
      alerts: offered.map((alert) => ({ ...alert, enabled: this.isWanted(userId, alert.id) })),
    };
  }

  update(userId: string, choices: AlertChoices): void {
    this.saved = { ...this.saved, [userId]: { ...this.saved[userId], ...choices } };
    this.store?.write(this.saved);
  }

  isWanted(userId: string, alertId: string): boolean {
    return this.saved[userId]?.[alertId] ?? true;
  }
}
