import { Hono } from "hono";
import { z } from "zod";
import type { AuthStore } from "./db/auth-store.js";
import { readBody } from "./http.js";
import {
  DEFAULT_ROLE_ID,
  memberPermissionsSchema,
  type PermissionManager,
  pluginAccessLevelSchema,
  userPermissionOverridesSchema,
} from "./permissions.js";
import { type PluginSettingsManager, pluginSettingsPatchSchema } from "./plugin-settings.js";
import type { AdminOverviewResponse, AdminPluginSummary, AuthUser, HubLink } from "./types.js";

const updateUserSchema = z.object({
  disabled: z.boolean(),
});

const updatePluginAccessSchema = z.strictObject({
  roles: z.record(z.string().min(1), pluginAccessLevelSchema).optional(),
  users: z.record(z.string().min(1), pluginAccessLevelSchema.nullable()).optional(),
});

const updateUserOverridesSchema = z.object({
  overrides: userPermissionOverridesSchema.nullable(),
});

export interface AdminRoutesOptions {
  permissions: PermissionManager;
  pluginSettings: PluginSettingsManager;
  pluginIds: readonly string[];
  describePlugins(): AdminPluginSummary[];
  links: readonly HubLink[];
  authStore?: AuthStore;
  oidcIssuer?: string;
  syncPocketIdGroups?: () => Promise<void>;
}

export function createAdminRoutes({
  permissions,
  pluginSettings,
  pluginIds,
  describePlugins,
  links,
  authStore,
  oidcIssuer,
  syncPocketIdGroups,
}: AdminRoutesOptions) {
  const app = new Hono<{ Variables: { user?: AuthUser } }>();
  const knownPlugins = new Set(pluginIds);

  const buildOverview = async (): Promise<AdminOverviewResponse> => {
    const users = authStore ? await authStore.listUsers() : [];
    const seenGroups = users.flatMap((user) => user.groups.map((name) => ({ name })));
    if (seenGroups.length > 0) permissions.syncOidcGroups(seenGroups);
    return {
      permissions: permissions.getMemberPermissions(),
      roles: permissions.getRoles(),
      userOverrides: permissions.getUserOverrides(),
      plugins: [...pluginIds],
      pluginDetails: describePlugins(),
      links: [...links],
      users,
      ...(oidcIssuer ? { oidcIssuer } : {}),
      ...(syncPocketIdGroups ? { pocketIdSyncEnabled: true } : {}),
    };
  };

  app.get("/overview", async (c) => c.json(await buildOverview()));

  app.put("/permissions", async (c) => {
    const next = await readBody(c, memberPermissionsSchema);
    const updated = permissions.updateMemberPermissions(next);
    return c.json({ permissions: updated });
  });

  app.put("/roles/:id", async (c) => {
    const roleId = c.req.param("id");
    if (!permissions.hasRole(roleId)) {
      return c.json({ error: "role not found" }, 404);
    }
    const next = await readBody(c, memberPermissionsSchema);
    const role = permissions.updateRole(roleId, next);
    return c.json({ role, roles: permissions.getRoles() });
  });

  app.delete("/roles/:id", (c) => {
    const roleId = c.req.param("id");
    if (roleId === DEFAULT_ROLE_ID) {
      return c.json({ error: "the default role cannot be deleted" }, 400);
    }
    if (!permissions.deleteRole(roleId)) {
      return c.json({ error: "role not found" }, 404);
    }
    return c.json({ ok: true, roles: permissions.getRoles() });
  });

  app.post("/sync-groups", async (c) => {
    if (!syncPocketIdGroups) {
      return c.json({ error: "Pocket ID API sync is not configured" }, 404);
    }
    await syncPocketIdGroups();
    return c.json(await buildOverview());
  });

  app.patch("/plugins/:id/settings", async (c) => {
    const pluginId = c.req.param("id");
    if (!knownPlugins.has(pluginId)) {
      return c.json({ error: "plugin not found" }, 404);
    }
    const patch = await readBody(c, pluginSettingsPatchSchema);
    const settings = pluginSettings.update(pluginId, patch);
    return c.json({ settings });
  });

  app.patch("/plugins/:id/access", async (c) => {
    const pluginId = c.req.param("id");
    if (!knownPlugins.has(pluginId)) {
      return c.json({ error: "plugin not found" }, 404);
    }
    const update = await readBody(c, updatePluginAccessSchema);
    permissions.setPluginAccess(pluginId, update);
    return c.json({
      roles: permissions.getRoles(),
      userOverrides: permissions.getUserOverrides(),
      permissions: permissions.getMemberPermissions(),
    });
  });

  app.put("/users/:id/overrides", async (c) => {
    const targetId = c.req.param("id");
    const { overrides } = await readBody(c, updateUserOverridesSchema);
    const saved = permissions.setUserOverrides(targetId, overrides);
    return c.json({
      overrides: saved,
      userOverrides: permissions.getUserOverrides(),
    });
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
