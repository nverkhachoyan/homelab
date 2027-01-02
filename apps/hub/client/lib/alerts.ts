import type { ActiveAlertSnooze, AlertSettings } from "../../server/types.js";
import { formatTime } from "./format.ts";

/** Tells one snooze from another: an alert can be snoozed as a whole and by camera at once. */
export const snoozeKey = (alertId: string, scope = ""): string => JSON.stringify([alertId, scope]);

/** The snoozes of one alert that are still running: the whole alert first, then each camera. */
export function activeSnoozes(
  { alerts, snoozes = [] }: AlertSettings,
  alertId: string,
  nowMs: number,
): ActiveAlertSnooze[] {
  const snoozedUntil = alerts.find((alert) => alert.id === alertId)?.snoozedUntil;
  const own = snoozes.filter((snooze) => snooze.alertId === alertId);
  // The hub says this twice, on the alert and in the list.
  if (snoozedUntil && own.every((snooze) => snooze.scope)) own.push({ alertId, snoozedUntil });
  return own
    .filter((snooze) => Date.parse(snooze.snoozedUntil) > nowMs)
    .sort((a, b) => (a.scope ?? "").localeCompare(b.scope ?? ""));
}

/** Such as "Snoozed until 3:45 PM" or "Front door — Snoozed until 3:45 PM". */
export function snoozeLabel({
  scope,
  snoozedUntil,
}: Pick<ActiveAlertSnooze, "scope" | "snoozedUntil">): string {
  const status = `Snoozed until ${formatTime(snoozedUntil)}`;
  return scope ? `${scopeName(scope)} — ${status}` : status;
}

/** A scope is a camera's id, such as `front_door`. */
export function scopeName(scope: string): string {
  const name = scope.replaceAll("_", " ");
  return `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
}

/** The settings as they are once one snooze has ended. The others keep running. */
export function withoutSnooze(settings: AlertSettings, alertId: string, scope = ""): AlertSettings {
  const snoozes = settings.snoozes?.filter(
    (snooze) => snoozeKey(snooze.alertId, snooze.scope) !== snoozeKey(alertId, scope),
  );
  return {
    ...settings,
    alerts: scope
      ? settings.alerts
      : settings.alerts.map((alert) => {
          if (alert.id !== alertId) return alert;
          const { snoozedUntil: _ended, ...rest } = alert;
          return rest;
        }),
    ...(snoozes ? { snoozes } : {}),
  };
}
