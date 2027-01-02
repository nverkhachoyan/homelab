import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { ActivityLog } from "./activity.js";
import { createAdminRoutes } from "./admin-routes.js";
import { AlertDismissals } from "./alert-dismissals.js";
import { AlertSnoozes } from "./alert-snoozes.js";
import {
  applyRefreshedCookie,
  checkCookieCsrf,
  createAuthenticator,
  isSecureOrigin,
  parseBearerToken,
  timingSafeEqualString,
} from "./auth.js";
import { type AuthRateLimitConfig, createAuthRoutes } from "./auth-routes.js";
import type { AuthScope, HubConfig } from "./config.js";
import type { AuthStore } from "./db/auth-store.js";
import type { PushTokenStore } from "./db/push-token-store.js";
import { errorMessage } from "./errors.js";
import type { EventBus, HubEvents } from "./events.js";
import { errorResponse, readBody, upstream } from "./http.js";
import { createLogger } from "./logger.js";
import { createActivityTools } from "./mcp/activity-tools.js";
import { createMcpRoutes } from "./mcp/routes.js";
import { createSpeechTools } from "./mcp/speech-tools.js";
import type { Notifier } from "./notifier.js";
import type { OidcClient } from "./oidc.js";
import { PermissionManager, type Principal } from "./permissions.js";
import { PhoneAlerts } from "./phone-alerts.js";
import type { PluginHost } from "./plugin-host.js";
import { PluginSettingsManager } from "./plugin-settings.js";
import { derivePushPreviewKey } from "./push-preview-token.js";
import {
  createCallerRateLimiter,
  createCallerRateLimitMiddleware,
  type RateLimitConfig,
} from "./rate-limit.js";
import { canViewNotifications, createActivityRoutes } from "./routes/activity.js";
import { createAlertsRoutes } from "./routes/alerts.js";
import { type AppEnv, getPrincipal, requireScope } from "./routes/context.js";
import { createDeviceRoutes } from "./routes/devices.js";
import { createPushPreviewRoutes } from "./routes/push-preview.js";
import { createStatusRoutes, describePlugins } from "./routes/status.js";
import type { HubAlert, NotifyMode } from "./types.js";

const log = createLogger("http");

/** Keeps proxies and tunnels from dropping an event stream that is quiet. */
const HEARTBEAT_MS = 25_000;
const MAX_REQUEST_BODY_BYTES = 1024 * 1024;
const DEFAULT_SLOW_REQUEST_MS = 1_000;
const DEFAULT_READY_TIMEOUT_MS = 2_000;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const PROBE_PATHS = new Set(["/healthz", "/readyz"]);
const INLINE_SCRIPT_RE = /<script(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi;

/**
 * All that a notification's buttons may post with the device's credential. It is read from a locked
 * phone, so think twice before adding to this: nothing here may open, unlock or configure anything.
 */
const PUSH_CREDENTIAL_ACTION_PATHS = new Set(["/api/alerts/snooze", "/api/alerts/dismiss"]);

const isPushCredentialAction = ({ method, path: requestPath }: { method: string; path: string }) =>
  method === "POST" && PUSH_CREDENTIAL_ACTION_PATHS.has(requestPath);

export function collectInlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const match of html.matchAll(INLINE_SCRIPT_RE)) {
    const body = match[1];
    if (!body) continue;
    const digest = crypto.createHash("sha256").update(body, "utf8").digest("base64");
    hashes.push(`'sha256-${digest}'`);
  }
  return hashes;
}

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
  mcpRateLimit?: RateLimitConfig;
  notifyRateLimit?: RateLimitConfig;
  permissions?: PermissionManager;
  pluginSettings?: PluginSettingsManager;
  syncPocketIdGroups?: () => Promise<void>;
  pushTokens?: PushTokenStore;
  /** Signs and verifies preview image links. Derived from the OIDC client secret by default. */
  pushPreviewKey?: Buffer;
  pushPreviewRateLimit?: RateLimitConfig;
  now?(): number;
  phoneAlerts?: PhoneAlerts;
  dismissals?: AlertDismissals;
  alertSnoozes?: AlertSnoozes;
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

function canReceiveTopic(topic: string, perms: PermissionManager, principal: Principal): boolean {
  if (topic === "status") return true;
  if (topic === "activity") return perms.canViewActivity(principal);
  if (topic === "notifications") return canViewNotifications(perms, principal);
  return perms.canAccessPlugin(principal, topic, "read");
}

function registerEventStream(
  app: Hono<AppEnv>,
  {
    events,
    perms,
    isShuttingDown,
  }: {
    events?: EventBus;
    perms: PermissionManager;
    isShuttingDown?: () => boolean;
  },
): void {
  app.get("/api/events", (c) => {
    const principal = getPrincipal(c);
    return streamSSE(c, async (stream) => {
      // Ending at once makes the browser try again later, when the new hub is up.
      if (isShuttingDown?.()) return;
      await new Promise<void>((resolve) => {
        let closed = false;
        const finish = () => {
          if (closed) return;
          closed = true;
          clearInterval(heartbeat);
          events?.off("invalidate", onInvalidate);
          events?.off("shutdown", finish);
          resolve();
        };
        const onInvalidate = ({ topic }: HubEvents["invalidate"]) => {
          if (closed || !canReceiveTopic(topic, perms, principal)) return;
          stream
            .writeSSE({ event: "invalidate", data: JSON.stringify({ topic }) })
            .catch((err: unknown) => {
              log.warn(`writing an event failed: ${errorMessage(err)}`);
              finish();
            });
        };
        const heartbeat = setInterval(() => {
          if (closed) return;
          stream.write(": ping\n\n").catch(() => finish());
        }, HEARTBEAT_MS);
        heartbeat.unref?.();

        events?.on("invalidate", onInvalidate);
        events?.on("shutdown", finish);
        stream.onAbort(finish);
        if (stream.aborted) {
          finish();
          return;
        }
        // Sends the response headers on their way without waiting for the first event.
        stream.write(": connected\n\n").catch(() => finish());
      });
    });
  });
}

function mountPlugins(
  app: Hono<AppEnv>,
  {
    host,
    perms,
    isPostTo,
  }: {
    host: PluginHost;
    perms: PermissionManager;
    isPostTo: (
      list: "readOnlyPosts" | "viewerPosts",
      req: { method: string; path: string },
    ) => boolean;
  },
): void {
  for (const { id, parts } of host.plugins) {
    app.use(`/api/plugins/${id}/*`, async (c, next) => {
      const required =
        SAFE_METHODS.has(c.req.method) ||
        isPostTo("readOnlyPosts", c.req) ||
        (c.get("user") && isPostTo("viewerPosts", c.req))
          ? "read"
          : "control";
      if (!perms.canAccessPlugin(getPrincipal(c), id, required)) {
        c.set("rejectReason", `plugin ${id} ${required} forbidden`);
        return c.json({ error: "forbidden" }, 403);
      }
      return next();
    });
    const pluginApp = new Hono();
    pluginApp.onError(errorResponse);
    try {
      parts.routes?.(pluginApp);
    } catch (err) {
      throw new Error(`Plugin "${id}" routes() failed: ${errorMessage(err)}`, { cause: err });
    }
    app.route(`/api/plugins/${id}`, pluginApp);
  }
}

function mountWebAssets(
  app: Hono<AppEnv>,
  webDir: string,
  oidcEnabled: boolean,
  indexHtml: string | undefined,
): void {
  if (indexHtml === undefined) return;
  if (!oidcEnabled) app.use("/*", requireScope("read"));
  app.get("/", (c) => c.html(indexHtml));
  app.use("/*", serveStatic({ root: path.relative(process.cwd(), webDir) || "." }));
  // The page's HTML under a script's address could end up in a CDN's cache.
  app.get("/_expo/*", (c) => c.text("not found", 404));
  app.get("*", (c) => c.html(indexHtml));
}

function resolveTokenLabel(
  headers: Headers,
  config: Pick<HubConfig, "apiToken" | "tokens">,
): string | undefined {
  const candidate = parseBearerToken(headers.get("authorization"));
  if (!candidate) return undefined;
  const matched: string[] = [];
  if (config.tokens) {
    for (const [name, entry] of Object.entries(config.tokens)) {
      if (timingSafeEqualString(candidate, entry.token)) matched.push(name);
    }
  }
  if (matched.length > 0) return `token:${matched.join("+")}`;
  if (config.apiToken && timingSafeEqualString(candidate, config.apiToken)) {
    return "token:api";
  }
  return undefined;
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
  mcpRateLimit: mcpRateLimitConfig,
  notifyRateLimit,
  permissions,
  pluginSettings,
  syncPocketIdGroups,
  pushTokens,
  pushPreviewKey = config.oidc ? derivePushPreviewKey(config.oidc.clientSecret) : undefined,
  pushPreviewRateLimit,
  now,
  phoneAlerts = new PhoneAlerts(),
  dismissals = new AlertDismissals(),
  alertSnoozes = new AlertSnoozes(),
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
  const indexFile = path.join(webDir, "index.html");
  const indexHtml = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, "utf8") : undefined;
  const inlineScriptHashes = indexHtml ? collectInlineScriptHashes(indexHtml) : [];
  const pluginIds = host.plugins.map(({ id }) => id);
  const perms =
    permissions ??
    new PermissionManager(
      pluginIds,
      links,
      () => events?.emit("invalidate", { topic: "status" }),
      config.oidc?.adminGroup,
    );
  const settingsMgr =
    pluginSettings ??
    new PluginSettingsManager(() => events?.emit("invalidate", { topic: "status" }));

  app.onError(errorResponse);
  app.use("*", async (c, next) => {
    const start = Date.now();
    await next();
    const requestPath = c.req.path;
    if (PROBE_PATHS.has(requestPath)) return;
    const durationMs = Date.now() - start;
    const status = c.res.status;
    if (status >= 400 || durationMs >= slowRequestMs) {
      const reason = c.get("rejectReason");
      const suffix = reason ? ` (${reason})` : "";
      log.warn(`${c.req.method} ${requestPath} -> ${status} (${durationMs}ms)${suffix}`, {
        method: c.req.method,
        path: requestPath,
        status,
        durationMs,
        ...(reason ? { reason } : {}),
      });
    }
  });
  app.use(
    "*",
    secureHeaders({
      xFrameOptions: "DENY",
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        frameSrc: ["'none'"],
        formAction: ["'self'"],
        scriptSrc: ["'self'", ...inlineScriptHashes],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:"],
        mediaSrc: ["'self'", "blob:"],
        connectSrc: ["'self'"],
        workerSrc: ["'self'", "blob:"],
        fontSrc: ["'self'", "data:"],
        manifestSrc: ["'self'"],
      },
    }),
  );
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

  app.use("/api/*", async (c, next) => {
    await next();
    if (!c.res.headers.has("cache-control")) {
      c.header("Cache-Control", "no-store");
    }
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
      trustProxy: config.trustProxy,
      trustedProxyCidrs: config.trustedProxyCidrs,
    }),
  );

  // Fetched by code that holds no session, so it has credentials of its own and stays before auth.
  app.route(
    "/api/push-preview",
    createPushPreviewRoutes({
      host,
      perms,
      authStore,
      pushTokens,
      pushPreviewKey,
      rateLimit: pushPreviewRateLimit,
      trustProxy: config.trustProxy,
      trustedProxyCidrs: config.trustedProxyCidrs,
      now,
    }),
  );

  /** Lets a device act on its own notification without a session, and do nothing else. */
  const signInNotificationAction = async (c: Context<AppEnv>): Promise<boolean> => {
    if (!isPushCredentialAction(c.req)) return false;
    const bearer = parseBearerToken(c.req.header("authorization"));
    const device = bearer ? await pushTokens?.validateSnapshotToken(bearer) : null;
    if (!device) return false;
    const { userId, role, groups } = device;
    c.set("user", { id: userId, name: "", role, groups });
    // No scopes, so that every scope check fails. The two routes look at the user's own instead.
    c.set("scopes", []);
    c.set("authMethod", "push-credential");
    return true;
  };

  const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
    const auth = await authenticate(c.req.raw.headers);
    if (!auth.ok) {
      if (await signInNotificationAction(c)) return next();
      c.set("rejectReason", "unauthenticated");
      return c.json({ error: "unauthorized" }, 401);
    }
    const isBrowserCloudflare =
      auth.method === "cloudflare" &&
      Boolean(c.req.header("origin") || c.req.header("sec-fetch-site"));
    if (
      (auth.method === "cookie" || auth.method === "dev" || isBrowserCloudflare) &&
      !SAFE_METHODS.has(c.req.method) &&
      !checkCookieCsrf(c.req.raw, config.oidc)
    ) {
      c.set("rejectReason", "csrf check failed");
      return c.json({ error: "csrf check failed" }, 403);
    }
    c.set("userEmail", auth.email);
    c.set("user", auth.user);
    c.set("scopes", auth.scopes ?? []);
    c.set("authMethod", auth.method);
    if (auth.method === "token") {
      c.set("tokenLabel", resolveTokenLabel(c.req.raw.headers, config));
    }
    c.set("sessionId", auth.sessionId);
    applyRefreshedCookie(c, auth, isSecureOrigin(config.oidc));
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
    if (c.get("authMethod") === "push-credential" && isPushCredentialAction(c.req)) return next();
    const { method } = c.req;
    const required: AuthScope =
      SAFE_METHODS.has(method) || isPostTo("readOnlyPosts", c.req) ? "read" : "control";
    return requireScope(required)(c, next);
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
      alertSnoozes,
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

  registerEventStream(app, { events, perms, isShuttingDown });

  const notifyRateLimiter = createCallerRateLimitMiddleware({
    bucket: "notify",
    config: notifyRateLimit,
    trustProxy: config.trustProxy,
    trustedProxyCidrs: config.trustedProxyCidrs,
  });

  for (const mode of ["speak", "announce"] satisfies NotifyMode[]) {
    app.post(`/${mode}`, requireScope("notify"), notifyRateLimiter, async (c) => {
      if (!perms.canSpeak(getPrincipal(c))) {
        return c.json({ error: "forbidden" }, 403);
      }
      const request = await readBody(c, notifySchema);
      return c.json(await upstream(() => notifier.send({ ...request, mode, source: "http" })));
    });
  }

  const mcpRateLimit = createCallerRateLimiter({
    bucket: "mcp",
    config: mcpRateLimitConfig,
    trustProxy: config.trustProxy,
    trustedProxyCidrs: config.trustedProxyCidrs,
  });
  app.use("/mcp", requireScope("mcp"));
  const speechTools = notifier.speaker ? createSpeechTools(notifier) : [];
  const activityTools = activity ? createActivityTools(activity, perms, pluginIds) : [];
  const pluginTools = host.plugins.flatMap(({ parts }) => parts.tools ?? []);
  app.route(
    "/",
    createMcpRoutes([...speechTools, ...activityTools, ...pluginTools], {
      permissions: perms,
      activity,
      rateLimit: mcpRateLimit,
      resolveContext: (c) => ({
        principal: getPrincipal(c),
        actor:
          c.get("user")?.name ??
          c.get("tokenLabel") ??
          c.get("userEmail") ??
          c.get("authMethod") ??
          "mcp",
      }),
    }),
  );

  mountPlugins(app, { host, perms, isPostTo });
  app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

  mountWebAssets(app, webDir, oidcEnabled, indexHtml);
  return app;
}
