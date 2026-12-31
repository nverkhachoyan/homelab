import { Hono } from "hono";
import { z } from "zod";
import { type AlertDismissals, alertId } from "../alert-dismissals.js";
import type { EventBus } from "../events.js";
import { readBody } from "../http.js";
import type { PermissionManager, Principal } from "../permissions.js";
import {
  alertChoicesSchema,
  type PhoneAlerts,
  PROBLEM_ALERTS,
  phoneAlertId,
} from "../phone-alerts.js";
import type { PluginHost } from "../plugin-host.js";
import type { PluginSettingsManager } from "../plugin-settings.js";
import type { HubAlert, PhoneAlert } from "../types.js";
import { type AppEnv, getPrincipal, requireUser } from "./context.js";
import { visibleAlerts } from "./status.js";

const dismissSchema = z.object({ id: z.string().min(1) });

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
  events?: EventBus;
  systemAlerts?(): HubAlert[];
}

export function createAlertsRoutes({
  host,
  perms,
  pluginSettings,
  phoneAlerts,
  dismissals,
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

  app.post(
    "/alerts/dismiss",
    requireUser("dismissing alerts needs a signed-in user"),
    async (c) => {
      const user = c.get("user");
      if (!user) return c.json({ error: "dismissing alerts needs a signed-in user" }, 400);
      const { id } = await readBody(c, dismissSchema);
      // One that is already resolved needs no dismissing.
      if (
        visibleAlerts(host, perms, getPrincipal(c), systemAlerts, pluginSettings).some(
          (alert) => alertId(alert) === id,
        )
      ) {
        dismissals.dismiss(user.id, id);
        events?.emit("invalidate", { topic: "status" });
      }
      return c.json({ ok: true });
    },
  );

  app.get("/alert-settings", requireUser("alert settings need a signed-in user"), (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "alert settings need a signed-in user" }, 400);
    return c.json(phoneAlerts.getSettings(user.id, offeredAlerts(getPrincipal(c))));
  });

  app.patch("/alert-settings", requireUser("alert settings need a signed-in user"), async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "alert settings need a signed-in user" }, 400);
    const choices = await readBody(c, alertChoicesSchema);
    const offered = offeredAlerts(getPrincipal(c));
    const known = new Set(offered.map(({ id }) => id));
    const unknown = Object.keys(choices).find((id) => !known.has(id));
    if (unknown) return c.json({ error: `there is no alert named ${unknown}` }, 400);
    phoneAlerts.update(user.id, choices);
    return c.json(phoneAlerts.getSettings(user.id, offered));
  });

  return app;
}
