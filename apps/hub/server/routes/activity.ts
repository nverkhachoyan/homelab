import { Hono } from "hono";
import { z } from "zod";
import { type ActivityLog, activityCategorySchema } from "../activity.js";
import { optionalQuery, readQuery } from "../http.js";
import type { Notifier } from "../notifier.js";
import type { PermissionManager, Principal } from "../permissions.js";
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

  const excludedSourcesFor = (principal: Principal) =>
    perms.isAdmin(principal)
      ? undefined
      : pluginIds.filter((id) => !perms.canAccessPlugin(principal, id, "read"));

  app.get("/notifications", async (c) => {
    const principal = getPrincipal(c);
    if (!canViewNotifications(perms, principal)) {
      return c.json({ error: "forbidden" }, 403);
    }
    const { limit } = readQuery(c, notificationsQuerySchema);
    return c.json({
      notifications: await notifier.query(limit, {
        excludeSources: excludedSourcesFor(principal),
      }),
    });
  });

  app.get("/activity", async (c) => {
    const principal = getPrincipal(c);
    if (!perms.canViewActivity(principal)) {
      return c.json({ error: "forbidden" }, 403);
    }
    const { limit, category, source, q } = readQuery(c, activityQuerySchema);
    const isAdmin = perms.isAdmin(principal);
    const excludeSystemCategory = !isAdmin && !perms.canViewSystem(principal);

    const events =
      (await activity?.query({
        limit,
        category,
        source,
        q,
        excludeSystemCategory,
        excludeSources: excludedSourcesFor(principal),
      })) ?? [];
    return c.json({ events });
  });

  return app;
}
