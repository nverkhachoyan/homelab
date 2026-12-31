import fs from "node:fs";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type MiddlewareHandler } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { ActivityLog } from "./activity.js";
import { createAdminRoutes } from "./admin-routes.js";
import { AlertDismissals, alertId } from "./alert-dismissals.js";
import { type AuthMethod, checkCookieCsrf, createAuthenticator, hasScope } from "./auth.js";
import { createAuthRoutes } from "./auth-routes.js";
import type { AuthScope, HubConfig } from "./config.js";
import type { AuthStore } from "./db/auth-store.js";
import type { PushTokenStore } from "./db/push-token-store.js";
import type { EventBus, HubEvents } from "./events.js";
import { EXPO_PUSH_TOKEN } from "./expo-push.js";
import { errorResponse, readBody } from "./http.js";
import { createActivityTools } from "./mcp/activity-tools.js";
import { createMcpRoutes } from "./mcp/routes.js";
import { createSpeechTools } from "./mcp/speech-tools.js";
import type { Notifier } from "./notifier.js";
import type { OidcClient } from "./oidc.js";
import { PermissionManager, type Principal } from "./permissions.js";
import { alertChoicesSchema, PhoneAlerts, PROBLEM_ALERTS, phoneAlertId } from "./phone-alerts.js";
import type { PluginHost } from "./plugin-host.js";
import { PluginSettingsManager } from "./plugin-settings.js";
import type {
  ActivityCategory,
  AdminPluginSummary,
  AuthUser,
  HubAlert,
  HubStatus,
  NotifyMode,
  PhoneAlert,
  StatusAlert,
} from "./types.js";

/** Keeps proxies and tunnels from dropping an event stream that is quiet. */
const HEARTBEAT_MS = 25_000;

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const notifySchema = z.object({
  message: z.string().trim().min(1),
  urgent: z.boolean().default(false),
  device: z.string().optional(),
});

const pushTokenSchema = z.object({
  token: z.string().max(256).regex(EXPO_PUSH_TOKEN, "not an Expo push token"),
  platform: z.enum(["ios", "android"]),
  deviceName: z.string().trim().min(1).max(120).optional(),
});

const dismissSchema = z.object({ id: z.string().min(1) });

const deletePushTokenSchema = z.object({ token: z.string().min(1).max(256) });

interface AppVariables {
  userEmail?: string;
  user?: AuthUser;
  scopes: readonly AuthScope[];
  authMethod?: AuthMethod;
  sessionId?: string;
}

interface AppOptions {
  config: HubConfig;
  host: PluginHost;
  notifier: Notifier;
  activity?: ActivityLog;
  events?: EventBus;
  authStore?: AuthStore;
  oidcClient?: OidcClient;
  permissions?: PermissionManager;
  pluginSettings?: PluginSettingsManager;
  syncPocketIdGroups?: () => Promise<void>;
  pushTokens?: PushTokenStore;
  phoneAlerts?: PhoneAlerts;
  dismissals?: AlertDismissals;
  isMqttConnected(): boolean | null;
  isShuttingDown?(): boolean;
  systemAlerts?(): HubAlert[];
  webDir: string;
}

function requireScope(scope: AuthScope): MiddlewareHandler<{ Variables: AppVariables }> {
  return async (c, next) => {
    if (!hasScope(c.get("scopes"), scope)) {
      console.warn(`[http] rejected insufficient scope for ${c.req.method} ${c.req.path}`);
      return c.json({ error: "forbidden" }, 403);
    }
    return next();
  };
}

export function collectHubAlerts(
  host: PluginHost,
  systemAlerts?: () => HubAlert[],
  pluginSettings?: PluginSettingsManager,
): HubAlert[] {
  const pluginAlerts = host.plugins.flatMap(({ id, error, parts }) => {
    const muteAlerts = pluginSettings?.get(id).muteAlerts ?? false;
    const alerts = error ? [`The ${id} plugin could not start.`] : (parts.alerts?.() ?? []);
    return alerts.map((alert) => {
      const normalized =
        typeof alert === "string" ? { plugin: id, message: alert } : { plugin: id, ...alert };
      return muteAlerts ? { ...normalized, quiet: true } : normalized;
    });
  });
  return [...(systemAlerts?.() ?? []), ...pluginAlerts];
}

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

export function createApp({
  config,
  host,
  notifier,
  activity,
  events,
  authStore,
  oidcClient,
  permissions,
  pluginSettings,
  syncPocketIdGroups,
  pushTokens,
  phoneAlerts = new PhoneAlerts(),
  dismissals = new AlertDismissals(),
  isMqttConnected,
  isShuttingDown,
  systemAlerts,
  webDir,
}: AppOptions) {
  const app = new Hono<{ Variables: AppVariables }>();
  const authenticate = createAuthenticator(config, authStore);
  const startedAtMs = Date.now();
  const { title, links } = config;
  const oidcEnabled = Boolean(config.oidc && authStore);
  const pluginIds = host.plugins.map(({ id }) => id);
  const perms =
    permissions ??
    new PermissionManager(
      pluginIds,
      links,
      undefined,
      () => events?.emit("invalidate", { topic: "status" }),
      config.oidc?.adminGroup,
    );
  const settingsMgr =
    pluginSettings ??
    new PluginSettingsManager(undefined, () => events?.emit("invalidate", { topic: "status" }));
  const getPrincipal = (c: {
    get: <K extends keyof AppVariables>(k: K) => AppVariables[K];
  }): Principal => ({
    user: c.get("user"),
    scopes: c.get("scopes"),
  });

  app.onError(errorResponse);
  app.get("/healthz", (c) =>
    isShuttingDown?.() ? c.json({ status: "shutting_down" }, 503) : c.json({ status: "ok" }),
  );

  app.route(
    "/api/auth",
    createAuthRoutes({
      oidc: config.oidc,
      oidcClient,
      authStore,
      onUserSignedIn: (groups) => perms.syncOidcGroups(groups.map((name) => ({ name }))),
      authenticate,
    }),
  );

  const requireAuth: MiddlewareHandler<{ Variables: AppVariables }> = async (c, next) => {
    const auth = await authenticate(c.req.raw.headers);
    if (!auth.ok) {
      console.warn(`[http] rejected unauthenticated ${c.req.method} ${c.req.path}`);
      return c.json({ error: "unauthorized" }, 401);
    }
    if (
      auth.method === "cookie" &&
      !SAFE_METHODS.has(c.req.method) &&
      !checkCookieCsrf(c.req.raw, config.oidc)
    ) {
      console.warn(`[http] rejected CSRF check for ${c.req.method} ${c.req.path}`);
      return c.json({ error: "csrf check failed" }, 403);
    }
    c.set("userEmail", auth.email);
    c.set("user", auth.user);
    c.set("scopes", auth.scopes ?? []);
    c.set("authMethod", auth.method);
    c.set("sessionId", auth.sessionId);
    return next();
  };

  // When OIDC is disabled, gate everything (including static assets) behind auth as before.
  // When OIDC is enabled, static SPA assets load publicly so unauthenticated users see the sign-in screen.
  if (!oidcEnabled) {
    app.use("*", requireAuth);
  } else {
    app.use("/api/*", requireAuth);
    app.use("/speak", requireAuth);
    app.use("/announce", requireAuth);
    app.use("/mcp", requireAuth);
  }

  const isPostTo = (
    list: "readOnlyPosts" | "viewerPosts",
    { method, path: requestPath }: { method: string; path: string },
  ) =>
    method === "POST" &&
    host.plugins.some(({ id, parts }) => {
      const prefix = `/api/plugins/${id}`;
      return (
        requestPath.startsWith(`${prefix}/`) &&
        parts[list]?.some((pattern) => pattern.test(requestPath.slice(prefix.length)))
      );
    });

  app.use("/api/*", async (c, next) => {
    const { method } = c.req;
    const required: AuthScope =
      method === "GET" || method === "HEAD" || isPostTo("readOnlyPosts", c.req)
        ? "read"
        : "control";
    if (!hasScope(c.get("scopes"), required)) {
      console.warn(`[http] rejected insufficient scope for ${c.req.method} ${c.req.path}`);
      return c.json({ error: "forbidden" }, 403);
    }
    return next();
  });

  const visibleAlerts = (principal: Principal) => {
    const canSystem = perms.canViewSystem(principal);
    return collectHubAlerts(host, canSystem ? systemAlerts : undefined, settingsMgr).filter(
      ({ plugin, quiet }) =>
        !quiet &&
        (plugin === "system" ? canSystem : perms.canAccessPlugin(principal, plugin, "read")),
    );
  };

  app.get("/api/status", (c) => {
    const user = c.get("user");
    const principal = getPrincipal(c);
    const canSystem = perms.canViewSystem(principal);
    const visiblePlugins = host.plugins.filter(({ id }) =>
      perms.canAccessPlugin(principal, id, "read"),
    );
    const alerts = visibleAlerts(principal).map((alert) =>
      user ? { ...alert, id: alertId(alert) } : alert,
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
      plugins: visiblePlugins.map(({ id, error, parts }) => {
        const pluginConfig = settingsMgr.get(id);
        return {
          id,
          error,
          pill: parts.pill?.(),
          ...(dismissedPlugins.has(id) ? { alertsDismissed: true } : {}),
          ...(pluginConfig.showOnOverview ? {} : { showOnOverview: false }),
          ...(pluginConfig.showCards ? {} : { showCards: false }),
        };
      }),
      alerts: alerts.filter((alert) => !isDismissed(alert)),
    };
    return c.json(status);
  });

  app.post("/api/alerts/dismiss", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "dismissing alerts needs a signed-in user" }, 400);
    const { id } = await readBody(c, dismissSchema);
    // One that is already resolved needs no dismissing.
    if (visibleAlerts(getPrincipal(c)).some((alert) => alertId(alert) === id)) {
      dismissals.dismiss(user.id, id);
      events?.emit("invalidate", { topic: "status" });
    }
    return c.json({ ok: true });
  });

  const describePlugins = (): AdminPluginSummary[] =>
    host.plugins.map(({ id, error, parts }) => {
      const rawAlerts = error ? [`The ${id} plugin could not start.`] : (parts.alerts?.() ?? []);
      const activeAlerts = rawAlerts.filter((alert) =>
        typeof alert === "string" ? true : !alert.quiet,
      ).length;
      return {
        id,
        ...(error ? { error } : {}),
        ...(parts.pill ? { pill: parts.pill() } : {}),
        activeAlerts,
        hasAlerts: Boolean(parts.alerts),
        announces: Boolean(parts.announces),
        phoneAlerts: (parts.phoneAlerts ?? []).map((alert) => ({
          ...alert,
          id: phoneAlertId(id, alert.id),
        })),
        settings: settingsMgr.get(id),
      };
    });

  app.use("/api/admin/*", requireScope("admin"));
  app.route(
    "/api/admin",
    createAdminRoutes({
      permissions: perms,
      pluginSettings: settingsMgr,
      pluginIds,
      describePlugins,
      links,
      authStore,
      oidcIssuer: config.oidc?.issuer,
      syncPocketIdGroups,
    }),
  );

  const offeredAlerts = (principal: Principal) => [
    ...listPhoneAlerts(host)
      .filter(({ plugin }) => perms.canAccessPlugin(principal, plugin, "read"))
      .map(({ plugin: _plugin, ...alert }) => alert),
    ...(perms.isAdmin(principal) ? PROBLEM_ALERTS : []),
  ];

  app.get("/api/alert-settings", (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "alert settings need a signed-in user" }, 400);
    return c.json(phoneAlerts.getSettings(user.id, offeredAlerts(getPrincipal(c))));
  });

  app.patch("/api/alert-settings", async (c) => {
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

  app.post("/api/devices/push-token", async (c) => {
    const user = c.get("user");
    const sessionId = c.get("sessionId");
    if (!pushTokens || !user || !sessionId) {
      return c.json({ error: "push notifications need a signed-in user session" }, 400);
    }
    const body = await readBody(c, pushTokenSchema);
    await pushTokens.upsertToken({ ...body, userId: user.id, sessionId });
    return c.json({ ok: true });
  });

  app.delete("/api/devices/push-token", async (c) => {
    const user = c.get("user");
    if (!pushTokens || !user || !c.get("sessionId")) {
      return c.json({ error: "push notifications need a signed-in user session" }, 400);
    }
    const token = c.req.query("token") || (await readBody(c, deletePushTokenSchema)).token;
    await pushTokens.deleteToken(token, user.id);
    return c.json({ ok: true });
  });

  app.get("/api/notifications", async (c) => {
    const rawLimit = c.req.query("limit");
    const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : undefined;
    return c.json({
      notifications: await notifier.query(Number.isFinite(parsedLimit) ? parsedLimit : undefined),
    });
  });

  app.get("/api/activity", async (c) => {
    const principal = getPrincipal(c);
    if (!perms.canViewActivity(principal)) {
      return c.json({ error: "forbidden" }, 403);
    }
    const rawLimit = c.req.query("limit");
    const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : undefined;
    const rawCategory = c.req.query("category");
    const category =
      rawCategory === "home" ||
      rawCategory === "security" ||
      rawCategory === "system" ||
      rawCategory === "notify"
        ? (rawCategory as ActivityCategory)
        : undefined;
    const source = c.req.query("source") || undefined;
    const q = c.req.query("q") || undefined;
    const fetched =
      (await activity?.query({
        limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
        category,
        source,
        q,
      })) ?? [];
    const canSystem = perms.canViewSystem(principal);
    const knownPlugins = new Set(pluginIds);
    const filtered = perms.isAdmin(principal)
      ? fetched
      : fetched.filter((entry) => {
          if (entry.category === "system" && !canSystem) return false;
          if (knownPlugins.has(entry.source)) {
            return perms.canAccessPlugin(principal, entry.source, "read");
          }
          return true;
        });
    return c.json({ events: filtered });
  });

  app.get("/api/events", (c) =>
    streamSSE(c, async (stream) => {
      // Ending at once makes the browser try again later, when the new hub is up.
      if (isShuttingDown?.()) return;
      await new Promise<void>((resolve) => {
        const onInvalidate = ({ topic }: HubEvents["invalidate"]) => {
          stream
            .writeSSE({ event: "invalidate", data: JSON.stringify({ topic }) })
            .catch((err: unknown) => console.warn("[http] writing an event failed:", err));
        };
        const heartbeat = setInterval(() => void stream.write(": ping\n\n"), HEARTBEAT_MS);
        const finish = () => {
          clearInterval(heartbeat);
          events?.off("invalidate", onInvalidate);
          events?.off("shutdown", finish);
          resolve();
        };
        events?.on("invalidate", onInvalidate);
        events?.on("shutdown", finish);
        stream.onAbort(finish);
        // Sends the response headers on their way without waiting for the first event.
        void stream.write(": connected\n\n");
      });
    }),
  );

  for (const mode of ["speak", "announce"] satisfies NotifyMode[]) {
    app.post(`/${mode}`, requireScope("notify"), async (c) => {
      if (!perms.canSpeak(getPrincipal(c))) {
        return c.json({ error: "forbidden" }, 403);
      }
      const request = await readBody(c, notifySchema);
      return c.json(await notifier.send({ ...request, mode, source: "http" }));
    });
  }

  app.use("/mcp", requireScope("mcp"));
  const speechTools = notifier.speaker ? createSpeechTools(notifier) : [];
  const activityTools = activity ? createActivityTools(activity) : [];
  const pluginTools = host.plugins.flatMap(({ parts }) => parts.tools ?? []);
  app.route("/", createMcpRoutes([...speechTools, ...activityTools, ...pluginTools]));

  for (const { id, parts } of host.plugins) {
    app.use(`/api/plugins/${id}/*`, async (c, next) => {
      const required =
        SAFE_METHODS.has(c.req.method) ||
        isPostTo("readOnlyPosts", c.req) ||
        (c.get("user") && isPostTo("viewerPosts", c.req))
          ? "read"
          : "control";
      if (!perms.canAccessPlugin(getPrincipal(c), id, required)) {
        console.warn(
          `[http] rejected plugin ${id} ${required} access for ${c.req.method} ${c.req.path}`,
        );
        return c.json({ error: "forbidden" }, 403);
      }
      return next();
    });
    const pluginApp = new Hono();
    pluginApp.onError(errorResponse);
    parts.routes?.(pluginApp);
    app.route(`/api/plugins/${id}`, pluginApp);
  }
  app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

  const indexFile = path.join(webDir, "index.html");
  if (fs.existsSync(indexFile)) {
    const indexHtml = fs.readFileSync(indexFile, "utf8");
    if (!oidcEnabled) app.use("/*", requireScope("read"));
    app.get("/", (c) => c.html(indexHtml));
    app.use("/*", serveStatic({ root: path.relative(process.cwd(), webDir) || "." }));
    // The page's HTML under a script's address could end up in a CDN's cache.
    app.get("/_expo/*", (c) => c.text("not found", 404));
    app.get("*", (c) => c.html(indexHtml));
  }
  return app;
}
