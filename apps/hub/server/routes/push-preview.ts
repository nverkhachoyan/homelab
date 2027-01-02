/**
 * Preview images for push notifications. The code that fetches them holds no session, so this is
 * mounted before sign-in and accepts only a device's snapshot token or a signed preview link.
 * Neither secret may be logged: log paths, never URLs.
 */
import { type Context, Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { parseBearerToken, scopesForRole } from "../auth.js";
import type { TrustProxyMode } from "../config.js";
import type { AuthStore } from "../db/auth-store.js";
import type { PushTokenStore } from "../db/push-token-store.js";
import type { PermissionManager, Principal } from "../permissions.js";
import type { PluginHost } from "../plugin-host.js";
import { verifyPushPreviewToken } from "../push-preview-token.js";
import { createCallerRateLimitMiddleware, type RateLimitConfig } from "../rate-limit.js";
import type { PushPreviewRef } from "../types.js";
import type { AppEnv } from "./context.js";

const MAX_PARAM_LENGTH = 128;
const CONTROL_CHARACTER = /\p{Cc}/u;

export interface PushPreviewRoutesOptions {
  host: PluginHost;
  perms: PermissionManager;
  authStore?: AuthStore;
  pushTokens?: PushTokenStore;
  /** Without it, signed links are refused. */
  pushPreviewKey?: Buffer;
  rateLimit?: RateLimitConfig;
  trustProxy?: TrustProxyMode;
  trustedProxyCidrs?: readonly string[];
  now?(): number;
}

interface Caller {
  principal: Principal;
  ref: PushPreviewRef;
}

function readRefParam(c: Context, name: keyof PushPreviewRef): string | undefined {
  const value = c.req.query(name);
  if (value === undefined) return undefined;
  if (!value || value.length > MAX_PARAM_LENGTH || CONTROL_CHARACTER.test(value)) {
    throw new HTTPException(400, { message: `invalid ${name}` });
  }
  return value;
}

export function createPushPreviewRoutes({
  host,
  perms,
  authStore,
  pushTokens,
  pushPreviewKey,
  rateLimit,
  trustProxy,
  trustedProxyCidrs,
  now = Date.now,
}: PushPreviewRoutesOptions) {
  const app = new Hono<AppEnv>();
  const limit = createCallerRateLimitMiddleware({
    bucket: "push-preview",
    config: rateLimit,
    trustProxy,
    trustedProxyCidrs,
    now,
  });

  // Both paths give the scopes the user's sessions have, as push eligibility does. Anything less
  // would refuse admins the plugins that API tokens are kept out of.

  /** A device may ask for anything its user can see, so it says what in the query. */
  const readDevice = async (c: Context, token: string): Promise<Caller | string> => {
    const device = await pushTokens?.validateSnapshotToken(token);
    if (!device) return "invalid snapshot token";
    const { userId, role, groups } = device;
    return {
      principal: { user: { id: userId, name: "", role, groups }, scopes: scopesForRole(role) },
      ref: {
        eventId: readRefParam(c, "eventId"),
        camera: readRefParam(c, "camera"),
        label: readRefParam(c, "label"),
      },
    };
  };

  /** A signed link shows only what it was signed for, whatever else the query says. */
  const readLink = async (token: string, pluginId: string): Promise<Caller | string> => {
    if (!pushPreviewKey || !authStore) return "preview links are not enabled";
    const payload = verifyPushPreviewToken(token, pushPreviewKey, now());
    if (!payload) return "invalid preview token";
    if (payload.plugin !== pluginId) return "preview token is for another plugin";
    // Looked up every time, so that disabling someone or changing their groups takes effect now.
    const user = await authStore.getActiveUser(payload.userId);
    if (!user) return "preview token user is not active";
    const { eventId, camera, label } = payload;
    const principal = { user, scopes: scopesForRole(user.role) };
    return { principal, ref: { eventId, camera, label } };
  };

  app.get("/:plugin/snapshot", limit, async (c) => {
    const pluginId = c.req.param("plugin");
    const bearer = parseBearerToken(c.req.header("authorization"));
    const signed = c.req.query("token");
    let caller: Caller | string = "no preview credential";
    if (bearer) caller = await readDevice(c, bearer);
    else if (signed) caller = await readLink(signed, pluginId);
    if (typeof caller === "string") {
      c.set("rejectReason", caller);
      return c.json({ error: "unauthorized" }, 401);
    }

    const parts = host.plugins.find(({ id }) => id === pluginId)?.parts;
    if (!parts?.pushPreview) return c.json({ error: "not found" }, 404);
    if (!perms.canAccessPlugin(caller.principal, pluginId, "read")) {
      c.set("rejectReason", `plugin ${pluginId} read forbidden`);
      return c.json({ error: "forbidden" }, 403);
    }
    const image = await parts.pushPreview(caller.ref, c.req.raw.signal);
    if (!image) return c.json({ error: "not found" }, 404);
    // Copied, because a response body cannot be a view of a buffer that might be shared.
    return c.body(new Uint8Array(image.body), 200, {
      "Content-Type": image.contentType,
      "Content-Length": String(image.body.byteLength),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
  });

  return app;
}
