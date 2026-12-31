import { Hono } from "hono";
import { z } from "zod";
import type { ActivityLog } from "../activity.js";
import { readQuery } from "../http.js";
import type { Notifier } from "../notifier.js";
import type { PermissionManager } from "../permissions.js";
import { type AppEnv, getPrincipal } from "./context.js";

const optionalPositiveInt = z.preprocess(
  (value) => (value === undefined || value === "" ? undefined : value),
  z.coerce.number().int().min(1).optional(),
);

const optionalNonEmptyString = z.preprocess(
  (value) => (value === undefined || value === "" ? undefined : value),
  z.string().min(1).optional(),
);

const notificationsQuerySchema = z.object({
  limit: optionalPositiveInt,
});

const activityQuerySchema = z.object({
  limit: optionalPositiveInt,
  category: z.preprocess(
    (value) => (value === undefined || value === "" ? undefined : value),
    z.enum(["home", "security", "system", "notify"]).optional(),
  ),
  source: optionalNonEmptyString,
  q: optionalNonEmptyString,
});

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
    const { limit } = readQuery(c, notificationsQuerySchema);
    return c.json({
      notifications: await notifier.query(limit),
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
    const excludeSources = isAdmin
      ? undefined
      : pluginIds.filter((id) => !perms.canAccessPlugin(principal, id, "read"));

    const events =
      (await activity?.query({
        limit,
        category,
        source,
        q,
        excludeSystemCategory,
        excludeSources,
      })) ?? [];
    return c.json({ events });
  });

  return app;
}
