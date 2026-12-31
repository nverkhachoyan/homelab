import fs from "node:fs";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { ActivityLog } from "./activity.js";
import { createAdminRoutes } from "./admin-routes.js";
import { AlertDismissals } from "./alert-dismissals.js";
import { checkCookieCsrf, createAuthenticator, hasScope } from "./auth.js";
import { type AuthRateLimitConfig, createAuthRoutes } from "./auth-routes.js";
import type { AuthScope, HubConfig } from "./config.js";
import type { AuthStore } from "./db/auth-store.js";
import type { PushTokenStore } from "./db/push-token-store.js";
import { errorMessage } from "./errors.js";
import type { EventBus, HubEvents } from "./events.js";
import { errorResponse, readBody } from "./http.js";
import { createLogger } from "./logger.js";
import { createActivityTools } from "./mcp/activity-tools.js";
import { createMcpRoutes } from "./mcp/routes.js";
import { createSpeechTools } from "./mcp/speech-tools.js";
import type { Notifier } from "./notifier.js";
import type { OidcClient } from "./oidc.js";
import { PermissionManager } from "./permissions.js";
import { PhoneAlerts } from "./phone-alerts.js";
import type { PluginHost } from "./plugin-host.js";
import { PluginSettingsManager } from "./plugin-settings.js";
import { createActivityRoutes } from "./routes/activity.js";
import { createAlertsRoutes, listPhoneAlerts } from "./routes/alerts.js";
import { type AppEnv, getPrincipal, requireScope } from "./routes/context.js";
import { createDeviceRoutes } from "./routes/devices.js";
import { collectHubAlerts, createStatusRoutes, describePlugins } from "./routes/status.js";
import type { HubAlert, NotifyMode } from "./types.js";

export { collectHubAlerts, listPhoneAlerts };

const log = createLogger("http");

/** Keeps proxies and tunnels from dropping an event stream that is quiet. */
const HEARTBEAT_MS = 25_000;
const MAX_REQUEST_BODY_BYTES = 1024 * 1024;
const DEFAULT_SLOW_REQUEST_MS = 1_000;
const DEFAULT_READY_TIMEOUT_MS = 2_000;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const PROBE_PATHS = new Set(["/healthz", "/readyz"]);

const notifySchema = z.object({
  message: z.string().trim().min(1),
  urgent: z.boolean().default(false),
  device: z.string().optional(),
});

interface AppOptions {
  config: HubConfig;
  host: PluginHost;
  notifier: Notifier;
  activity?: ActivityLog;
  events?: EventBus;
  authStore?: AuthStore;
  oidcClient?: OidcClient;
  authRateLimit?: AuthRateLimitConfig;
  permissions?: PermissionManager;
  pluginSettings?: PluginSettingsManager;
  syncPocketIdGroups?: () => Promise<void>;
  pushTokens?: PushTokenStore;
  phoneAlerts?: PhoneAlerts;
  dismissals?: AlertDismissals;
  isMqttConnected(): boolean | null;
  isShuttingDown?(): boolean;
  checkReady?(): Promise<boolean>;
  readyTimeoutMs?: number;
  slowRequestMs?: number;
  systemAlerts?(): HubAlert[];
  webDir: string;
}

async function runReadinessCheck(
  checkReady: () => Promise<boolean>,
  timeoutMs: number,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      checkReady().catch(() => false),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createApp({
  config,
  host,
  notifier,
  activity,
  events,
  authStore,
  oidcClient,
  authRateLimit,
  permissions,
  pluginSettings,
  syncPocketIdGroups,
  pushTokens,
  phoneAlerts = new PhoneAlerts(),
  dismissals = new AlertDismissals(),
  isMqttConnected,
  isShuttingDown,
  checkReady,
  readyTimeoutMs = DEFAULT_READY_TIMEOUT_MS,
  slowRequestMs = DEFAULT_SLOW_REQUEST_MS,
  systemAlerts,
  webDir,
}: AppOptions) {
  const app = new Hono<AppEnv>();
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

  app.onError(errorResponse);
  app.use("*", async (c, next) => {
    const start = Date.now();
    await next();
    const requestPath = c.req.path;
    if (PROBE_PATHS.has(requestPath)) return;
    const durationMs = Date.now() - start;
    const status = c.res.status;
    if (status >= 400 || durationMs >= slowRequestMs) {
      log.warn(`${c.req.method} ${requestPath} -> ${status} (${durationMs}ms)`, {
        method: c.req.method,
        path: requestPath,
        status,
        durationMs,
      });
    }
  });
  app.use("*", secureHeaders());
  app.use(
    "*",
    bodyLimit({
      maxSize: MAX_REQUEST_BODY_BYTES,
      onError: (c) => c.json({ error: "request body too large" }, 413),
    }),
  );

  app.get("/healthz", (c) =>
    isShuttingDown?.() ? c.json({ status: "shutting_down" }, 503) : c.json({ status: "ok" }),
  );

  app.get("/readyz", async (c) => {
    if (isShuttingDown?.()) return c.json({ status: "shutting_down" }, 503);
    if (!checkReady) return c.json({ status: "ok" });
    const ready = await runReadinessCheck(checkReady, readyTimeoutMs);
    return ready ? c.json({ status: "ok" }) : c.json({ status: "not_ready" }, 503);
  });

  app.route(
    "/api/auth",
    createAuthRoutes({
      oidc: config.oidc,
      oidcClient,
      authStore,
      onUserSignedIn: (groups) => perms.syncOidcGroups(groups.map((name) => ({ name }))),
      authenticate,
      rateLimit: authRateLimit,
    }),
  );

  const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
    const auth = await authenticate(c.req.raw.headers);
    if (!auth.ok) {
      log.warn(`rejected unauthenticated ${c.req.method} ${c.req.path}`);
      return c.json({ error: "unauthorized" }, 401);
    }
    if (
      auth.method === "cookie" &&
      !SAFE_METHODS.has(c.req.method) &&
      !checkCookieCsrf(c.req.raw, config.oidc)
    ) {
      log.warn(`rejected CSRF check for ${c.req.method} ${c.req.path}`);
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
      log.warn(`rejected insufficient scope for ${c.req.method} ${c.req.path}`);
      return c.json({ error: "forbidden" }, 403);
    }
    return next();
  });

  app.route(
    "/api",
    createStatusRoutes({
      title,
      links,
      startedAtMs,
      host,
      perms,
      pluginSettings: settingsMgr,
      dismissals,
      isMqttConnected,
      systemAlerts,
    }),
  );

  app.route(
    "/api",
    createAlertsRoutes({
      host,
      perms,
      pluginSettings: settingsMgr,
      phoneAlerts,
      dismissals,
      events,
      systemAlerts,
    }),
  );

  app.route("/api", createDeviceRoutes({ pushTokens }));

  app.route(
    "/api",
    createActivityRoutes({
      activity,
      notifier,
      perms,
      pluginIds,
    }),
  );

  app.use("/api/admin/*", requireScope("admin"));
  app.route(
    "/api/admin",
    createAdminRoutes({
      permissions: perms,
      pluginSettings: settingsMgr,
      pluginIds,
      describePlugins: () => describePlugins(host, settingsMgr),
      links,
      authStore,
      oidcIssuer: config.oidc?.issuer,
      syncPocketIdGroups,
    }),
  );

  app.get("/api/events", (c) =>
    streamSSE(c, async (stream) => {
      // Ending at once makes the browser try again later, when the new hub is up.
      if (isShuttingDown?.()) return;
      await new Promise<void>((resolve) => {
        const onInvalidate = ({ topic }: HubEvents["invalidate"]) => {
          stream
            .writeSSE({ event: "invalidate", data: JSON.stringify({ topic }) })
            .catch((err: unknown) => log.warn(`writing an event failed: ${errorMessage(err)}`));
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
      try {
        return c.json(await notifier.send({ ...request, mode, source: "http" }));
      } catch (err) {
        if (err instanceof HTTPException) throw err;
        throw new HTTPException(502, { message: errorMessage(err) });
      }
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
        log.warn(`rejected plugin ${id} ${required} access for ${c.req.method} ${c.req.path}`);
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
