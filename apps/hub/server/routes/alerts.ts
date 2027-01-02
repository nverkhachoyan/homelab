import { type Context, Hono } from "hono";
import { z } from "zod";
import { type AlertDismissals, alertId } from "../alert-dismissals.js";
import type { AlertSnoozes } from "../alert-snoozes.js";
import { scopesForRole } from "../auth.js";
import type { EventBus } from "../events.js";
import { readBody, readQuery } from "../http.js";
import type { PermissionManager, Principal } from "../permissions.js";
import {
  alertChoicesSchema,
  type PhoneAlerts,
  PROBLEM_ALERTS,
  phoneAlertId,
} from "../phone-alerts.js";
import type { PluginHost } from "../plugin-host.js";
import type { PluginSettingsManager } from "../plugin-settings.js";
import type { AlertSettings, AuthUser, HubAlert, PhoneAlert } from "../types.js";
import { type AppEnv, getPrincipal, getRequiredUser } from "./context.js";
import { visibleAlerts } from "./status.js";

const dismissSchema = z.object({ id: z.string().min(1) });
const snoozeTargetSchema = z.object({
  alertId: z.string().min(1).max(128),
  // A camera name. Postgres cannot store some control characters, so none are let in.
  scope: z
    .string()
    .trim()
    .max(64)
    .regex(/^\P{Cc}*$/u, "must not contain control characters")
    .optional(),
});
const snoozeSchema = snoozeTargetSchema.extend({
  durationMinutes: z.number().int().min(1).max(480).default(15),
});
const SNOOZE_USER_ERROR = "snoozing alerts needs a signed-in user";
const DISMISS_USER_ERROR = "dismissing alerts needs a signed-in user";
const SETTINGS_USER_ERROR = "alert settings need a signed-in user";

/** Every alert the plugins can send to phones, with the plugin that a user has to have access to. */
export function listPhoneAlerts(host: PluginHost): Array<PhoneAlert & { plugin: string }> {
  return host.plugins.flatMap(({ id: plugin, parts }) =>
    (parts.phoneAlerts ?? []).map((alert) => ({
      ...alert,
      plugin,
      id: phoneAlertId(plugin, alert.id),
    })),
  );
}

export interface AlertsRoutesOptions {
  host: PluginHost;
  perms: PermissionManager;
  pluginSettings: PluginSettingsManager;
  phoneAlerts: PhoneAlerts;
  dismissals: AlertDismissals;
  alertSnoozes: AlertSnoozes;
  events?: EventBus;
  systemAlerts?(): HubAlert[];
}

export function createAlertsRoutes({
  host,
  perms,
  pluginSettings,
  phoneAlerts,
  dismissals,
  alertSnoozes,
  events,
  systemAlerts,
}: AlertsRoutesOptions) {
  const app = new Hono<AppEnv>();

  const offeredAlerts = (principal: Principal) => [
    ...listPhoneAlerts(host)
      .filter(({ plugin }) => perms.canAccessPlugin(principal, plugin, "read"))
      .map(({ plugin: _plugin, ...alert }) => alert),
    ...(perms.isAdmin(principal) ? PROBLEM_ALERTS : []),
  ];

  /**
   * Who is asking, for the two actions a notification may take. Its credential carries no scopes,
   * so the user is judged by what their sessions could do.
   */
  const actionPrincipal = (c: Context<AppEnv>, user: AuthUser): Principal =>
    c.get("authMethod") === "push-credential"
      ? { user, scopes: scopesForRole(user.role) }
      : getPrincipal(c);

  const readSettings = (userId: string, offered: readonly PhoneAlert[]): AlertSettings => {
    const known = new Set(offered.map(({ id }) => id));
    const snoozes = alertSnoozes
      .getActiveSnoozes(userId)
      .filter(({ alertId: id }) => known.has(id));
    const wholeAlerts = new Map(
      snoozes
        .filter(({ scope }) => !scope)
        .map(({ alertId: id, snoozedUntil }) => [id, snoozedUntil]),
    );
    return {
      alerts: phoneAlerts.getSettings(userId, offered).alerts.map((alert) => {
        const snoozedUntil = wholeAlerts.get(alert.id);
        return snoozedUntil ? { ...alert, snoozedUntil } : alert;
      }),
      ...(snoozes.length > 0 ? { snoozes } : {}),
    };
  };

  app.post("/alerts/dismiss", async (c) => {
    const user = getRequiredUser(c, DISMISS_USER_ERROR);
    const { id } = await readBody(c, dismissSchema);
    // One that is already resolved needs no dismissing.
    if (
      visibleAlerts(host, perms, actionPrincipal(c, user), systemAlerts, pluginSettings).some(
        (alert) => alertId(alert) === id,
      )
    ) {
      dismissals.dismiss(user.id, id);
      events?.emit("invalidate", { topic: "status" });
    }
    return c.json({ ok: true });
  });

  app.post("/alerts/snooze", async (c) => {
    const user = getRequiredUser(c, SNOOZE_USER_ERROR);
    const { alertId: id, durationMinutes, scope = "" } = await readBody(c, snoozeSchema);
    if (!offeredAlerts(actionPrincipal(c, user)).some((alert) => alert.id === id)) {
      return c.json({ error: `there is no alert named ${id}` }, 400);
    }
    const snooze = alertSnoozes.snooze(user.id, id, durationMinutes * 60_000, scope);
    return c.json({ ok: true, ...snooze });
  });

  // Sessions only: the notification credential cannot turn alerts back on.
  app.delete("/alerts/snooze", async (c) => {
    const user = getRequiredUser(c, SNOOZE_USER_ERROR);
    const { alertId: id, scope = "" } =
      c.req.query("alertId") !== undefined
        ? readQuery(c, snoozeTargetSchema)
        : await readBody(c, snoozeTargetSchema);
    // Not checked against what is offered, so that a snooze can be cleared after losing access.
    alertSnoozes.clear(user.id, id, scope);
    return c.json({ ok: true });
  });

  app.get("/alert-settings", (c) => {
    const user = getRequiredUser(c, SETTINGS_USER_ERROR);
    return c.json(readSettings(user.id, offeredAlerts(getPrincipal(c))));
  });

  app.patch("/alert-settings", async (c) => {
    const user = getRequiredUser(c, SETTINGS_USER_ERROR);
    const choices = await readBody(c, alertChoicesSchema);
    const offered = offeredAlerts(getPrincipal(c));
    const known = new Set(offered.map(({ id }) => id));
    const unknown = Object.keys(choices).find((id) => !known.has(id));
    if (unknown) return c.json({ error: `there is no alert named ${unknown}` }, 400);
    phoneAlerts.update(user.id, choices);
    return c.json(readSettings(user.id, offered));
  });

  return app;
}
