import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { type AuthMethod, hasScope } from "../auth.js";
import type { AuthScope } from "../config.js";
import type { Principal } from "../permissions.js";
import type { AuthUser } from "../types.js";

export interface AppVariables {
  userEmail?: string;
  user?: AuthUser;
  scopes: readonly AuthScope[];
  authMethod?: AuthMethod;
  tokenLabel?: string;
  sessionId?: string;
  rejectReason?: string;
}

export type AppEnv = { Variables: AppVariables };

export function getPrincipal(c: {
  get: <K extends keyof AppVariables>(k: K) => AppVariables[K];
}): Principal {
  return {
    user: c.get("user"),
    scopes: c.get("scopes"),
  };
}

export function getRequiredUser(c: Context<AppEnv>, message: string): AuthUser {
  const user = c.get("user");
  if (!user) throw new HTTPException(400, { message });
  return user;
}

export function requireScope(scope: AuthScope): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!hasScope(c.get("scopes"), scope)) {
      c.set("rejectReason", `insufficient scope (${scope})`);
      return c.json({ error: "forbidden" }, 403);
    }
    return next();
  };
}

export function requireUser(
  message: string,
  options: { requireSession?: boolean } = {},
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!c.get("user") || (options.requireSession && !c.get("sessionId"))) {
      return c.json({ error: message }, 400);
    }
    return next();
  };
}
