import type { MiddlewareHandler } from "hono";
import { type AuthMethod, hasScope } from "../auth.js";
import type { AuthScope } from "../config.js";
import { createLogger } from "../logger.js";
import type { Principal } from "../permissions.js";

const log = createLogger("http");

import type { AuthUser } from "../types.js";

export interface AppVariables {
  userEmail?: string;
  user?: AuthUser;
  scopes: readonly AuthScope[];
  authMethod?: AuthMethod;
  sessionId?: string;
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

export function requireScope(scope: AuthScope): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!hasScope(c.get("scopes"), scope)) {
      log.warn(`rejected insufficient scope for ${c.req.method} ${c.req.path}`);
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
