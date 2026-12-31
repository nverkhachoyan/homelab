import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import type {
  AdminOverviewResponse,
  AdminUserSummary,
  MemberPermissions,
  PluginAccessLevel,
  PluginSettings,
  UserPermissionOverrides,
} from "../../server/types.js";
import { adminApi } from "../api";
import { useToast } from "../components/Toast";
import { errorMessage } from "../lib/format";

export function useAdminOverview(enabled = true) {
  const showToast = useToast();
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const mutations = useRef(0);

  const load = useCallback(async () => {
    if (!enabled) return;
    const before = mutations.current;
    try {
      const next = await adminApi.getOverview();
      setOverview((prev) => (prev && mutations.current !== before ? prev : next));
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Failed to load settings"));
    }
  }, [enabled]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const runMutation = async (
    applyOptimistic: (current: AdminOverviewResponse) => AdminOverviewResponse,
    commit: () => Promise<(current: AdminOverviewResponse) => AdminOverviewResponse>,
    successMessage?: string,
    failureMessage = "Could not save changes",
  ) => {
    if (!overview) return;
    const previous = overview;
    mutations.current += 1;
    setOverview(applyOptimistic(previous));
    setSaving(true);
    try {
      const applyResult = await commit();
      setOverview((current) => (current ? applyResult(current) : current));
      if (successMessage) showToast("ok", successMessage);
    } catch (err) {
      setOverview(previous);
      showToast("err", errorMessage(err, failureMessage));
    } finally {
      setSaving(false);
    }
  };

  const savePermissions = (next: MemberPermissions, message = "Permissions saved") =>
    saveRole("default", next, message);

  const saveRole = (roleId: string, next: MemberPermissions, message = "Role saved") =>
    runMutation(
      (current) => ({
        ...current,
        permissions: roleId === "default" ? next : current.permissions,
        roles: current.roles.map((role) =>
          role.id === roleId ? { ...role, permissions: next } : role,
        ),
      }),
      async () => {
        const { roles } = await adminApi.updateRole(roleId, next);
        const defaultRole = roles.find((role) => role.id === "default");
        return (current) => ({
          ...current,
          roles,
          ...(defaultRole ? { permissions: defaultRole.permissions } : {}),
        });
      },
      message,
      "Could not save role",
    );

  const deleteRole = (roleId: string, label: string) =>
    runMutation(
      (current) => ({
        ...current,
        roles: current.roles.filter((role) => role.id !== roleId),
      }),
      async () => {
        const { roles } = await adminApi.deleteRole(roleId);
        return (current) => ({ ...current, roles });
      },
      `Removed ${label}`,
      "Could not remove role",
    );

  const savePluginSettings = (pluginId: string, patch: Partial<PluginSettings>, message?: string) =>
    runMutation(
      (current) => ({
        ...current,
        pluginDetails: current.pluginDetails.map((plugin) =>
          plugin.id === pluginId
            ? { ...plugin, settings: { ...plugin.settings, ...patch } }
            : plugin,
        ),
      }),
      async () => {
        const { settings } = await adminApi.updatePluginSettings(pluginId, patch);
        return (current) => ({
          ...current,
          pluginDetails: current.pluginDetails.map((plugin) =>
            plugin.id === pluginId ? { ...plugin, settings } : plugin,
          ),
        });
      },
      message,
      "Could not save plugin settings",
    );

  const savePluginAccess = (
    pluginId: string,
    update: {
      roles?: Record<string, PluginAccessLevel>;
      users?: Record<string, PluginAccessLevel | null>;
    },
    message?: string,
  ) =>
    runMutation(
      (current) => {
        const nextRoles = update.roles
          ? current.roles.map((role) =>
              role.id in (update.roles ?? {})
                ? {
                    ...role,
                    permissions: {
                      ...role.permissions,
                      plugins: {
                        ...role.permissions.plugins,
                        [pluginId]: update.roles?.[role.id] ?? "none",
                      },
                    },
                  }
                : role,
            )
          : current.roles;
        const nextOverrides = { ...current.userOverrides };
        if (update.users) {
          for (const [userId, level] of Object.entries(update.users)) {
            const existing = nextOverrides[userId] ?? {};
            const plugins = { ...existing.plugins };
            if (level === null) delete plugins[pluginId];
            else plugins[pluginId] = level;
            nextOverrides[userId] = { ...existing, plugins };
          }
        }
        return { ...current, roles: nextRoles, userOverrides: nextOverrides };
      },
      async () => {
        const result = await adminApi.updatePluginAccess(pluginId, update);
        return (current) => ({
          ...current,
          roles: result.roles,
          userOverrides: result.userOverrides,
          permissions: result.permissions,
        });
      },
      message,
      "Could not save access",
    );

  const saveUserOverrides = (
    userId: string,
    overrides: UserPermissionOverrides | null,
    message = "User overrides saved",
  ) =>
    runMutation(
      (current) => {
        const nextOverrides = { ...current.userOverrides };
        if (overrides) nextOverrides[userId] = overrides;
        else delete nextOverrides[userId];
        return { ...current, userOverrides: nextOverrides };
      },
      async () => {
        const { userOverrides } = await adminApi.updateUserOverrides(userId, overrides);
        return (current) => ({ ...current, userOverrides });
      },
      message,
      "Could not save overrides",
    );

  const syncGroups = async () => {
    setSyncing(true);
    try {
      const next = await adminApi.syncGroups();
      setOverview(next);
      setError(null);
      showToast("ok", "Synced groups from Pocket ID");
    } catch (err) {
      showToast("err", errorMessage(err, "Could not sync from Pocket ID"));
    } finally {
      setSyncing(false);
    }
  };

  return {
    overview,
    error,
    saving,
    syncing,
    load,
    savePermissions,
    saveRole,
    deleteRole,
    savePluginSettings,
    savePluginAccess,
    saveUserOverrides,
    syncGroups,
  };
}

export function useUserActions(onChanged: () => Promise<void>) {
  const showToast = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);

  const change = async (id: string, action: () => Promise<string>, failureText: string) => {
    setBusyId(id);
    try {
      showToast("ok", await action());
      await onChanged();
    } catch (err) {
      showToast("err", errorMessage(err, failureText));
    } finally {
      setBusyId(null);
    }
  };

  const toggleDisabled = ({ id, name, disabledAt }: AdminUserSummary) =>
    change(
      id,
      async () => {
        await adminApi.setUserDisabled(id, !disabledAt);
        return disabledAt ? `Re-enabled ${name}` : `Disabled ${name}`;
      },
      "Could not update user",
    );

  const signOutDevices = ({ id, name }: AdminUserSummary) =>
    change(
      id,
      async () => {
        const { revoked } = await adminApi.revokeUserSessions(id);
        if (revoked === 0) return `${name} has no active sessions`;
        return `Signed out ${revoked} ${revoked === 1 ? "device" : "devices"} for ${name}`;
      },
      "Could not revoke sessions",
    );

  return { busyId, toggleDisabled, signOutDevices };
}
