import { Hono } from "hono";
import { z } from "zod";
import { type ActivityListOptions, type ActivityLog, activityCategorySchema } from "../activity.js";
import { optionalQuery, readQuery } from "../http.js";
import type { Notifier } from "../notifier.js";
import {
  type PermissionManager,
  type Principal,
  TOKEN_RESTRICTED_PLUGINS,
} from "../permissions.js";
import { type AppEnv, getPrincipal } from "./context.js";

const optionalPositiveInt = optionalQuery(z.coerce.number().int().min(1));
const optionalSearchText = optionalQuery(z.string().min(1).max(200));

const notificationsQuerySchema = z.object({
  limit: optionalPositiveInt,
});

const activityQuerySchema = z.object({
  limit: optionalPositiveInt,
  category: optionalQuery(activityCategorySchema),
  source: optionalSearchText,
  q: optionalSearchText,
});

export function canViewNotifications(perms: PermissionManager, principal: Principal): boolean {
  return (
    perms.canViewActivity(principal) ||
    perms.canSpeak(principal) ||
    perms.canAccessPlugin(principal, "alexa", "read")
  );
}

export function excludedSourcesFor(
  perms: PermissionManager,
  principal: Principal,
  pluginIds: readonly string[],
): string[] | undefined {
  if (perms.isAdmin(principal)) return undefined;
  const candidates = new Set([...pluginIds, ...TOKEN_RESTRICTED_PLUGINS]);
  const excluded: string[] = [];
  for (const id of candidates) {
    if (!perms.canAccessPlugin(principal, id, "read")) {
      excluded.push(id);
    }
  }
  return excluded;
}

export function activityVisibilityFor(
  perms: PermissionManager,
  principal: Principal,
  pluginIds: readonly string[],
): Pick<
  ActivityListOptions,
  "excludeSystemCategory" | "excludeSecurityCategory" | "excludeSources"
> {
  const isAdmin = perms.isAdmin(principal);
  const isNonAdminToken = !isAdmin && !principal.user;
  return {
    excludeSystemCategory: !isAdmin && !perms.canViewSystem(principal),
    excludeSecurityCategory: isNonAdminToken,
    excludeSources: excludedSourcesFor(perms, principal, pluginIds),
  };
}

export interface ActivityRoutesOptions {
  activity?: ActivityLog;
  notifier: Notifier;
  perms: PermissionManager;
  pluginIds: readonly string[];
}

export function createActivityRoutes({
  activity,
  notifier,
  perms,
  pluginIds,
}: ActivityRoutesOptions) {
  const app = new Hono<AppEnv>();

  app.get("/notifications", async (c) => {
    const principal = getPrincipal(c);
    if (!canViewNotifications(perms, principal)) {
      return c.json({ error: "forbidden" }, 403);
    }
    const { limit } = readQuery(c, notificationsQuerySchema);
    return c.json({
      notifications: await notifier.query(limit, {
        excludeSources: excludedSourcesFor(perms, principal, pluginIds),
      }),
    });
  });

  app.get("/activity", async (c) => {
    const principal = getPrincipal(c);
    if (!perms.canViewActivity(principal)) {
      return c.json({ error: "forbidden" }, 403);
    }
    const { limit, category, source, q } = readQuery(c, activityQuerySchema);
    const visibility = activityVisibilityFor(perms, principal, pluginIds);

    const events =
      (await activity?.query({
        limit,
        category,
        source,
        q,
        ...visibility,
      })) ?? [];
    return c.json({ events });
  });

  return app;
}
