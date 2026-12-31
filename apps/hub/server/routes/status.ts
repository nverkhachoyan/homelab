import { Hono } from "hono";
import { type AlertDismissals, alertId } from "../alert-dismissals.js";
import { errorMessage } from "../errors.js";
import { createLogger } from "../logger.js";
import type { PermissionManager, Principal } from "../permissions.js";
import { phoneAlertId } from "../phone-alerts.js";
import type { LoadedPlugin, PluginHost } from "../plugin-host.js";
import type { PluginSettingsManager } from "../plugin-settings.js";
import type {
  AdminPluginSummary,
  HubAlert,
  HubLink,
  HubStatus,
  StatusAlert,
  StatusPill,
} from "../types.js";
import { type AppEnv, getPrincipal } from "./context.js";

const log = createLogger("status");

function safePluginAlerts({ id, error, parts }: LoadedPlugin): HubAlert[] {
  if (error) return [{ plugin: id, message: `The ${id} plugin could not start.` }];
  if (!parts.alerts) return [];
  try {
    return parts
      .alerts()
      .map((alert) =>
        typeof alert === "string" ? { plugin: id, message: alert } : { plugin: id, ...alert },
      );
  } catch (err) {
    log.warn(`plugin "${id}" alerts() failed: ${errorMessage(err)}`);
    return [{ plugin: id, message: `Could not check ${id} alerts.` }];
  }
}

function safePluginPill({ id, parts }: LoadedPlugin): StatusPill | undefined {
  if (!parts.pill) return undefined;
  try {
    return parts.pill();
  } catch (err) {
    log.warn(`plugin "${id}" pill() failed: ${errorMessage(err)}`);
    return undefined;
  }
}

export function collectHubAlerts(
  host: PluginHost,
  systemAlerts?: () => HubAlert[],
  pluginSettings?: PluginSettingsManager,
): HubAlert[] {
  const pluginAlerts = host.plugins.flatMap((plugin) => {
    const muteAlerts = pluginSettings?.get(plugin.id).muteAlerts ?? false;
    const alerts = safePluginAlerts(plugin);
    return muteAlerts ? alerts.map((alert) => ({ ...alert, quiet: true })) : alerts;
  });
  return [...(systemAlerts?.() ?? []), ...pluginAlerts];
}

export function visibleAlerts(
  host: PluginHost,
  perms: PermissionManager,
  principal: Principal,
  systemAlerts?: () => HubAlert[],
  pluginSettings?: PluginSettingsManager,
): HubAlert[] {
  const canSystem = perms.canViewSystem(principal);
  return collectHubAlerts(host, canSystem ? systemAlerts : undefined, pluginSettings).filter(
    ({ plugin, quiet }) =>
      !quiet &&
      (plugin === "system" ? canSystem : perms.canAccessPlugin(principal, plugin, "read")),
  );
}

export function describePlugins(
  host: PluginHost,
  pluginSettings: PluginSettingsManager,
): AdminPluginSummary[] {
  return host.plugins.map((plugin) => {
    const { id, error, parts } = plugin;
    const activeAlerts = safePluginAlerts(plugin).filter((alert) => !alert.quiet).length;
    const pill = safePluginPill(plugin);
    return {
      id,
      ...(error ? { error } : {}),
      ...(pill ? { pill } : {}),
      activeAlerts,
      hasAlerts: Boolean(parts.alerts),
      announces: Boolean(parts.announces),
      phoneAlerts: (parts.phoneAlerts ?? []).map((alert) => ({
        ...alert,
        id: phoneAlertId(id, alert.id),
      })),
      settings: pluginSettings.get(id),
    };
  });
}

export interface StatusRoutesOptions {
  title: string;
  links: readonly HubLink[];
  startedAtMs: number;
  host: PluginHost;
  perms: PermissionManager;
  pluginSettings: PluginSettingsManager;
  dismissals: AlertDismissals;
  isMqttConnected(): boolean | null;
  systemAlerts?(): HubAlert[];
}

export function createStatusRoutes({
  title,
  links,
  startedAtMs,
  host,
  perms,
  pluginSettings,
  dismissals,
  isMqttConnected,
  systemAlerts,
}: StatusRoutesOptions) {
  const app = new Hono<AppEnv>();

  app.get("/status", (c) => {
    const user = c.get("user");
    const principal = getPrincipal(c);
    const canSystem = perms.canViewSystem(principal);
    const visiblePlugins = host.plugins.filter(({ id }) =>
      perms.canAccessPlugin(principal, id, "read"),
    );
    const alerts = visibleAlerts(host, perms, principal, systemAlerts, pluginSettings).map(
      (alert) => (user ? { ...alert, id: alertId(alert) } : alert),
    );
    const isDismissed = ({ id }: StatusAlert) =>
      Boolean(user && id && dismissals.isDismissed(user.id, id));
    const dismissedPlugins = new Set(alerts.filter(isDismissed).map(({ plugin }) => plugin));
    const status: HubStatus = {
      title,
      links: perms.filterLinks(principal, links),
      userEmail: c.get("userEmail"),
      ...(user ? { user } : {}),
      capabilities: perms.capabilitiesFor(principal),
      uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
      quietHours: { range: "", active: false },
      mqttConnected: canSystem ? isMqttConnected() : null,
      plugins: visiblePlugins.map((plugin) => {
        const { id, error } = plugin;
        const pluginConfig = pluginSettings.get(id);
        return {
          id,
          error,
          pill: safePluginPill(plugin),
          ...(dismissedPlugins.has(id) ? { alertsDismissed: true } : {}),
          ...(pluginConfig.showOnOverview ? {} : { showOnOverview: false }),
          ...(pluginConfig.showCards ? {} : { showCards: false }),
        };
      }),
      alerts: alerts.filter((alert) => !isDismissed(alert)),
    };
    return c.json(status);
  });

  return app;
}
