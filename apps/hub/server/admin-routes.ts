import { Hono } from "hono";
import { z } from "zod";
import type { AuthStore } from "./db/auth-store.js";
import { readBody } from "./http.js";
import { memberPermissionsSchema, type PermissionManager } from "./permissions.js";
import type { AdminOverviewResponse, AuthUser, HubLink } from "./types.js";

const updateUserSchema = z.object({
  disabled: z.boolean(),
});

interface AdminRoutesOptions {
  permissions: PermissionManager;
  pluginIds: readonly string[];
  links: readonly HubLink[];
  authStore?: AuthStore;
  oidcIssuer?: string;
}

export function createAdminRoutes({
  permissions,
  pluginIds,
  links,
  authStore,
  oidcIssuer,
}: AdminRoutesOptions) {
  const app = new Hono<{ Variables: { user?: AuthUser } }>();

  app.get("/overview", async (c) => {
    const users = authStore ? await authStore.listUsers() : [];
    const body: AdminOverviewResponse = {
      permissions: permissions.getMemberPermissions(),
      plugins: [...pluginIds],
      links: [...links],
      users,
      ...(oidcIssuer ? { oidcIssuer } : {}),
    };
    return c.json(body);
  });

  app.put("/permissions", async (c) => {
    const next = await readBody(c, memberPermissionsSchema);
    const updated = permissions.updateMemberPermissions(next);
    return c.json({ permissions: updated });
  });

  app.patch("/users/:id", async (c) => {
    if (!authStore) return c.json({ error: "user management requires database auth" }, 404);
    const targetId = c.req.param("id");
    const actor = c.get("user");
    const { disabled } = await readBody(c, updateUserSchema);
    if (disabled && actor?.id === targetId) {
      return c.json({ error: "you cannot disable your own account" }, 400);
    }
    const found = await authStore.setUserDisabled(targetId, disabled);
    if (!found) return c.json({ error: "user not found" }, 404);
    return c.json({ ok: true });
  });

  app.delete("/users/:id/sessions", async (c) => {
    if (!authStore) return c.json({ error: "user management requires database auth" }, 404);
    const targetId = c.req.param("id");
    const revoked = await authStore.revokeAllUserSessions(targetId);
    return c.json({ ok: true, revoked });
  });

  return app;
}
