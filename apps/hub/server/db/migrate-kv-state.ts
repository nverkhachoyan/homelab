import { inArray } from "drizzle-orm";
import { z } from "zod";
import { createLogger } from "../logger.js";
import {
  cleanOverrides,
  DEFAULT_ROLE_ID,
  memberPermissionsSchema,
  policyV2Schema,
} from "../permissions.js";
import { DEFAULT_PLUGIN_SETTINGS, pluginSettingsPatchSchema } from "../plugin-settings.js";
import type { HubDb } from "./client.js";
import {
  accessRoles,
  kvStore,
  pluginSettings,
  userAlertDismissals,
  userAlertPreferences,
  userPermissionOverrides,
  users,
} from "./schema.js";

const log = createLogger("db-migrate-kv");

export const NORMALIZED_KV_KEYS = [
  "plugin-settings",
  "role-permissions",
  "phone-alerts",
  "dismissed-alerts",
] as const;

const pluginSettingsBlobSchema = z.record(z.string().min(1), pluginSettingsPatchSchema);
const phoneAlertsBlobSchema = z.record(z.string().min(1), z.record(z.string().min(1), z.boolean()));
const dismissedAlertsBlobSchema = z.record(z.string().min(1), z.array(z.string().min(1)));

export interface KvStateMigrationSummary {
  skipped: boolean;
  pluginSettings: number;
  roles: number;
  userOverrides: number;
  alertPreferences: number;
  alertDismissals: number;
  skippedOrphanUsers: number;
}

/**
 * Transactionally migrates legacy core hub state blobs out of `kv_store` into normalized
 * relational tables, skipping orphaned user IDs that no longer exist in `users`.
 */
export async function migrateKvHubState(db: HubDb): Promise<KvStateMigrationSummary> {
  const existing = await db
    .select({ key: kvStore.key, value: kvStore.value })
    .from(kvStore)
    .where(inArray(kvStore.key, [...NORMALIZED_KV_KEYS]));

  if (existing.length === 0) {
    return {
      skipped: true,
      pluginSettings: 0,
      roles: 0,
      userOverrides: 0,
      alertPreferences: 0,
      alertDismissals: 0,
      skippedOrphanUsers: 0,
    };
  }

  const byKey = new Map(existing.map((row) => [row.key, row.value]));
  const summary: KvStateMigrationSummary = {
    skipped: false,
    pluginSettings: 0,
    roles: 0,
    userOverrides: 0,
    alertPreferences: 0,
    alertDismissals: 0,
    skippedOrphanUsers: 0,
  };

  await db.transaction(async (tx) => {
    const validUserIds = new Set(
      (await tx.select({ id: users.id }).from(users)).map((row) => row.id),
    );
    const orphanUsers = new Set<string>();
    const migratedKeys: string[] = [];

    const rawSettings = byKey.get("plugin-settings");
    if (rawSettings !== undefined) {
      const parsed = pluginSettingsBlobSchema.safeParse(rawSettings);
      if (parsed.success) {
        for (const [pluginId, patch] of Object.entries(parsed.data)) {
          const merged = { ...DEFAULT_PLUGIN_SETTINGS, ...patch };
          const inserted = await tx
            .insert(pluginSettings)
            .values({
              pluginId,
              showOnOverview: merged.showOnOverview,
              showCards: merged.showCards,
              muteAlerts: merged.muteAlerts,
              muteVoice: merged.muteVoice,
              muteActivity: merged.muteActivity,
            })
            .onConflictDoNothing({ target: pluginSettings.pluginId })
            .returning({ pluginId: pluginSettings.pluginId });
          summary.pluginSettings += inserted.length;
        }
        migratedKeys.push("plugin-settings");
      } else {
        log.warn('skipping malformed kv_store key "plugin-settings"; keeping row intact');
      }
    }

    const rawPermissions = byKey.get("role-permissions");
    if (rawPermissions !== undefined) {
      const v2 = policyV2Schema.safeParse(rawPermissions);
      if (v2.success) {
        for (const role of v2.data.roles) {
          const inserted = await tx
            .insert(accessRoles)
            .values({
              id: role.id,
              name: role.name,
              source: role.source,
              permissions: role.permissions,
            })
            .onConflictDoNothing({ target: accessRoles.id })
            .returning({ id: accessRoles.id });
          summary.roles += inserted.length;
        }
        for (const [userId, override] of Object.entries(v2.data.userOverrides)) {
          if (!validUserIds.has(userId)) {
            orphanUsers.add(userId);
            continue;
          }
          const cleaned = cleanOverrides(override);
          if (!cleaned) continue;
          const inserted = await tx
            .insert(userPermissionOverrides)
            .values({ userId, overrides: cleaned })
            .onConflictDoNothing({ target: userPermissionOverrides.userId })
            .returning({ userId: userPermissionOverrides.userId });
          summary.userOverrides += inserted.length;
        }
        migratedKeys.push("role-permissions");
      } else {
        const legacy = memberPermissionsSchema.safeParse(rawPermissions);
        if (legacy.success) {
          const inserted = await tx
            .insert(accessRoles)
            .values({
              id: DEFAULT_ROLE_ID,
              name: "Default",
              source: "builtin",
              permissions: legacy.data,
            })
            .onConflictDoNothing({ target: accessRoles.id })
            .returning({ id: accessRoles.id });
          summary.roles += inserted.length;
          migratedKeys.push("role-permissions");
        } else {
          log.warn('skipping malformed kv_store key "role-permissions"; keeping row intact');
        }
      }
    }

    const rawPhoneAlerts = byKey.get("phone-alerts");
    if (rawPhoneAlerts !== undefined) {
      const parsed = phoneAlertsBlobSchema.safeParse(rawPhoneAlerts);
      if (parsed.success) {
        for (const [userId, choices] of Object.entries(parsed.data)) {
          if (!validUserIds.has(userId)) {
            orphanUsers.add(userId);
            continue;
          }
          for (const [alertId, enabled] of Object.entries(choices)) {
            const inserted = await tx
              .insert(userAlertPreferences)
              .values({ userId, alertId, enabled })
              .onConflictDoNothing({
                target: [userAlertPreferences.userId, userAlertPreferences.alertId],
              })
              .returning({ alertId: userAlertPreferences.alertId });
            summary.alertPreferences += inserted.length;
          }
        }
        migratedKeys.push("phone-alerts");
      } else {
        log.warn('skipping malformed kv_store key "phone-alerts"; keeping row intact');
      }
    }

    const rawDismissals = byKey.get("dismissed-alerts");
    if (rawDismissals !== undefined) {
      const parsed = dismissedAlertsBlobSchema.safeParse(rawDismissals);
      if (parsed.success) {
        for (const [userId, ids] of Object.entries(parsed.data)) {
          if (!validUserIds.has(userId)) {
            orphanUsers.add(userId);
            continue;
          }
          for (const alertId of new Set(ids)) {
            const inserted = await tx
              .insert(userAlertDismissals)
              .values({ userId, alertId })
              .onConflictDoNothing({
                target: [userAlertDismissals.userId, userAlertDismissals.alertId],
              })
              .returning({ alertId: userAlertDismissals.alertId });
            summary.alertDismissals += inserted.length;
          }
        }
        migratedKeys.push("dismissed-alerts");
      } else {
        log.warn('skipping malformed kv_store key "dismissed-alerts"; keeping row intact');
      }
    }

    if (migratedKeys.length > 0) {
      await tx.delete(kvStore).where(inArray(kvStore.key, migratedKeys));
    }
    summary.skippedOrphanUsers = orphanUsers.size;
  });

  log.info(
    `migrated kv_store hub state: settings=${summary.pluginSettings}, roles=${summary.roles}, overrides=${summary.userOverrides}, alertPrefs=${summary.alertPreferences}, dismissals=${summary.alertDismissals}, skippedOrphans=${summary.skippedOrphanUsers}`,
  );
  return summary;
}
