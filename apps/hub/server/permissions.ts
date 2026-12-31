import { z } from "zod";
import { hasScope } from "./auth.js";
import type { AuthScope } from "./config.js";
import type { Store } from "./store.js";
import type {
  AccessRole,
  AuthUser,
  HubCapabilities,
  HubLink,
  MemberPermissions,
  PluginAccessLevel,
  UserPermissionOverrides,
} from "./types.js";

export const DEFAULT_ROLE_ID = "default";

const DEFAULT_CONTROL_PLUGINS = new Set([
  "homekit-thermostat",
  "matter",
  "vangogh-diffuser",
  "alexa",
]);
const DEFAULT_READ_PLUGINS = new Set(["frigate", "sunpower", "media"]);
const DEFAULT_HIDDEN_LINK_LABELS = new Set(["radarr", "sonarr", "prowlarr"]);
const ACCESS_RANK: Record<PluginAccessLevel, number> = { none: 0, read: 1, control: 2 };

export const pluginAccessLevelSchema = z.enum(["none", "read", "control"]);

export const memberPermissionsSchema = z.object({
  plugins: z.record(z.string().min(1), pluginAccessLevelSchema),
  showSystemSection: z.boolean(),
  showActivity: z.boolean(),
  allowSpeech: z.boolean(),
  hiddenLinks: z.array(z.string()),
});

export const userPermissionOverridesSchema = z
  .strictObject({
    plugins: z.record(z.string().min(1), pluginAccessLevelSchema),
    showSystemSection: z.boolean(),
    showActivity: z.boolean(),
    allowSpeech: z.boolean(),
    hiddenLinks: z.array(z.string()),
  })
  .partial();

const accessRoleSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  source: z.enum(["builtin", "oidc"]),
  permissions: memberPermissionsSchema,
});

const policyV2Schema = z.object({
  version: z.literal(2),
  roles: z.array(accessRoleSchema),
  userOverrides: z.record(z.string().min(1), userPermissionOverridesSchema).default({}),
});

export type StoredAccessPolicy = z.output<typeof policyV2Schema>;

export function defaultPluginAccess(pluginId: string): PluginAccessLevel {
  if (DEFAULT_CONTROL_PLUGINS.has(pluginId)) return "control";
  if (DEFAULT_READ_PLUGINS.has(pluginId)) return "read";
  return "none";
}

export function buildDefaultPermissions(
  pluginIds: readonly string[],
  links: readonly HubLink[],
): MemberPermissions {
  const plugins: Record<string, PluginAccessLevel> = {};
  for (const id of pluginIds) {
    plugins[id] = defaultPluginAccess(id);
  }
  const hiddenLinks = links
    .filter((link) => DEFAULT_HIDDEN_LINK_LABELS.has(link.label.trim().toLowerCase()))
    .map((link) => link.url);
  return {
    plugins,
    showSystemSection: false,
    showActivity: true,
    allowSpeech: true,
    hiddenLinks,
  };
}

export function buildMinimalPermissions(
  pluginIds: readonly string[],
  links: readonly HubLink[],
): MemberPermissions {
  return {
    plugins: Object.fromEntries(pluginIds.map((id) => [id, "none" as const])),
    showSystemSection: false,
    showActivity: false,
    allowSpeech: false,
    hiddenLinks: links.map((link) => link.url),
  };
}

export interface Principal {
  user?: AuthUser;
  scopes: readonly AuthScope[];
}

export interface OidcGroupInfo {
  name: string;
  friendlyName?: string;
}

export class PermissionManager {
  private roles: Map<string, AccessRole>;
  private userOverrides: Record<string, UserPermissionOverrides>;

  constructor(
    private readonly pluginIds: readonly string[],
    private readonly links: readonly HubLink[],
    private readonly store?: Store<StoredAccessPolicy | MemberPermissions>,
    private readonly onChange?: () => void,
    private readonly adminGroup?: string,
  ) {
    const defaults = buildDefaultPermissions(pluginIds, links);
    this.roles = new Map();
    this.userOverrides = {};

    const saved = this.store?.read();
    const v2 = saved ? policyV2Schema.safeParse(saved) : null;
    if (v2?.success) {
      for (const role of v2.data.roles) {
        const base =
          role.id === DEFAULT_ROLE_ID ? defaults : buildMinimalPermissions(pluginIds, links);
        this.roles.set(role.id, {
          ...role,
          permissions: {
            ...base,
            ...role.permissions,
            plugins: { ...base.plugins, ...role.permissions.plugins },
          },
        });
      }
      this.userOverrides = { ...v2.data.userOverrides };
    } else if (saved) {
      const legacy = memberPermissionsSchema.safeParse(saved);
      if (legacy.success) {
        this.roles.set(DEFAULT_ROLE_ID, {
          id: DEFAULT_ROLE_ID,
          name: "Default",
          source: "builtin",
          permissions: {
            ...defaults,
            ...legacy.data,
            plugins: { ...defaults.plugins, ...legacy.data.plugins },
          },
        });
      }
    }

    if (!this.roles.has(DEFAULT_ROLE_ID)) {
      this.roles.set(DEFAULT_ROLE_ID, {
        id: DEFAULT_ROLE_ID,
        name: "Default",
        source: "builtin",
        permissions: defaults,
      });
    }
  }

  private normalizePermissions(
    permissions: MemberPermissions,
    fallback: "default" | "minimal",
  ): MemberPermissions {
    const plugins: Record<string, PluginAccessLevel> = {};
    for (const id of this.pluginIds) {
      plugins[id] =
        permissions.plugins[id] ?? (fallback === "default" ? defaultPluginAccess(id) : "none");
    }
    return {
      plugins,
      showSystemSection: permissions.showSystemSection,
      showActivity: permissions.showActivity,
      allowSpeech: permissions.allowSpeech,
      hiddenLinks: [...new Set(permissions.hiddenLinks)],
    };
  }

  private snapshotRole(role: AccessRole): AccessRole {
    return {
      ...role,
      permissions: this.normalizePermissions(
        role.permissions,
        role.id === DEFAULT_ROLE_ID ? "default" : "minimal",
      ),
    };
  }

  private persist(): void {
    const policy: StoredAccessPolicy = {
      version: 2,
      roles: [...this.roles.values()],
      userOverrides: this.userOverrides,
    };
    this.store?.write(policy);
    this.onChange?.();
  }

  getMemberPermissions(): MemberPermissions {
    const role = this.roles.get(DEFAULT_ROLE_ID);
    return this.normalizePermissions(
      role?.permissions ?? buildDefaultPermissions(this.pluginIds, this.links),
      "default",
    );
  }

  updateMemberPermissions(next: MemberPermissions): MemberPermissions {
    return this.updateRole(DEFAULT_ROLE_ID, next).permissions;
  }

  getRoles(): AccessRole[] {
    const builtin = this.roles.get(DEFAULT_ROLE_ID);
    const oidc = [...this.roles.values()]
      .filter((role) => role.id !== DEFAULT_ROLE_ID)
      .sort((a, b) => a.name.localeCompare(b.name));
    return [
      ...(builtin ? [this.snapshotRole(builtin)] : []),
      ...oidc.map((role) => this.snapshotRole(role)),
    ];
  }

  hasRole(roleId: string): boolean {
    return this.roles.has(roleId);
  }

  updateRole(roleId: string, next: MemberPermissions): AccessRole {
    const existing = this.roles.get(roleId);
    if (!existing) {
      throw new Error(`Unknown role "${roleId}"`);
    }
    const updated: AccessRole = {
      ...existing,
      permissions: {
        plugins: { ...existing.permissions.plugins, ...next.plugins },
        showSystemSection: next.showSystemSection,
        showActivity: next.showActivity,
        allowSpeech: next.allowSpeech,
        hiddenLinks: [...new Set(next.hiddenLinks)],
      },
    };
    this.roles.set(roleId, updated);
    this.persist();
    return this.snapshotRole(updated);
  }

  deleteRole(roleId: string): boolean {
    if (roleId === DEFAULT_ROLE_ID) return false;
    const deleted = this.roles.delete(roleId);
    if (deleted) this.persist();
    return deleted;
  }

  /** Registers newly seen Pocket ID groups and updates their friendly names. */
  syncOidcGroups(groups: readonly OidcGroupInfo[]): boolean {
    let changed = false;
    for (const raw of groups) {
      const id = raw.name.trim();
      if (!id || id === DEFAULT_ROLE_ID || (this.adminGroup && id === this.adminGroup)) continue;
      const name = raw.friendlyName?.trim() || id;
      const existing = this.roles.get(id);
      if (existing) {
        if (raw.friendlyName?.trim() && existing.name !== name) {
          this.roles.set(id, { ...existing, name });
          changed = true;
        }
        continue;
      }
      // Seed an existing "family" group from Default so upgrading preserves current access.
      const permissions =
        id.toLowerCase() === "family"
          ? this.getMemberPermissions()
          : buildMinimalPermissions(this.pluginIds, this.links);
      this.roles.set(id, { id, name, source: "oidc", permissions });
      changed = true;
    }
    if (changed) this.persist();
    return changed;
  }

  getUserOverrides(): Record<string, UserPermissionOverrides> {
    const copy: Record<string, UserPermissionOverrides> = {};
    for (const [userId, override] of Object.entries(this.userOverrides)) {
      copy[userId] = {
        ...override,
        ...(override.plugins ? { plugins: { ...override.plugins } } : {}),
        ...(override.hiddenLinks ? { hiddenLinks: [...override.hiddenLinks] } : {}),
      };
    }
    return copy;
  }

  setUserOverrides(
    userId: string,
    overrides: UserPermissionOverrides | null,
  ): UserPermissionOverrides | null {
    const cleaned = overrides ? cleanOverrides(overrides) : null;
    if (!cleaned) {
      if (userId in this.userOverrides) {
        delete this.userOverrides[userId];
        this.persist();
      }
      return null;
    }
    this.userOverrides = { ...this.userOverrides, [userId]: cleaned };
    this.persist();
    return this.getUserOverrides()[userId] ?? null;
  }

  setPluginAccess(
    pluginId: string,
    update: {
      roles?: Record<string, PluginAccessLevel>;
      users?: Record<string, PluginAccessLevel | null>;
    },
  ): void {
    let changed = false;
    if (update.roles) {
      for (const [roleId, level] of Object.entries(update.roles)) {
        const existing = this.roles.get(roleId);
        if (!existing) continue;
        if (existing.permissions.plugins[pluginId] === level) continue;
        this.roles.set(roleId, {
          ...existing,
          permissions: {
            ...existing.permissions,
            plugins: { ...existing.permissions.plugins, [pluginId]: level },
          },
        });
        changed = true;
      }
    }
    if (update.users) {
      for (const [userId, level] of Object.entries(update.users)) {
        const current = this.userOverrides[userId] ?? {};
        const nextPlugins = { ...current.plugins };
        if (level === null) {
          delete nextPlugins[pluginId];
        } else {
          nextPlugins[pluginId] = level;
        }
        const cleaned = cleanOverrides({ ...current, plugins: nextPlugins });
        if (!cleaned) {
          if (userId in this.userOverrides) {
            delete this.userOverrides[userId];
            changed = true;
          }
        } else {
          this.userOverrides = { ...this.userOverrides, [userId]: cleaned };
          changed = true;
        }
      }
    }
    if (changed) this.persist();
  }

  isAdmin(principal: Principal): boolean {
    return hasScope(principal.scopes, "admin");
  }

  private isMember(principal: Principal): boolean {
    return !this.isAdmin(principal) && principal.user?.role === "member";
  }

  /** Resolves effective permissions for a non-admin user: Pocket ID group union + user overrides. */
  resolveForMember(user: Pick<AuthUser, "id" | "groups">): MemberPermissions {
    const matchedRoles = (user.groups ?? [])
      .filter(
        (group) => group !== DEFAULT_ROLE_ID && (!this.adminGroup || group !== this.adminGroup),
      )
      .map((group) => this.roles.get(group))
      .filter((role): role is AccessRole => Boolean(role));

    const base =
      matchedRoles.length > 0
        ? unionPermissions(
            matchedRoles.map((role) => this.snapshotRole(role).permissions),
            this.pluginIds,
            this.links,
          )
        : this.getMemberPermissions();

    const override = this.userOverrides[user.id];
    if (!override) return base;

    return {
      plugins: { ...base.plugins, ...override.plugins },
      showSystemSection: override.showSystemSection ?? base.showSystemSection,
      showActivity: override.showActivity ?? base.showActivity,
      allowSpeech: override.allowSpeech ?? base.allowSpeech,
      hiddenLinks: override.hiddenLinks ? [...new Set(override.hiddenLinks)] : base.hiddenLinks,
    };
  }

  pluginAccess(principal: Principal, pluginId: string): PluginAccessLevel {
    if (this.isAdmin(principal)) return "control";
    if (this.isMember(principal) && principal.user) {
      return this.resolveForMember(principal.user).plugins[pluginId] ?? "none";
    }
    if (hasScope(principal.scopes, "control")) return "control";
    if (hasScope(principal.scopes, "read")) return "read";
    return "none";
  }

  canAccessPlugin(principal: Principal, pluginId: string, required: "read" | "control"): boolean {
    const level = this.pluginAccess(principal, pluginId);
    if (required === "control") return level === "control";
    return level === "read" || level === "control";
  }

  canViewSystem(principal: Principal): boolean {
    if (this.isAdmin(principal)) return true;
    if (this.isMember(principal) && principal.user) {
      return this.resolveForMember(principal.user).showSystemSection;
    }
    return hasScope(principal.scopes, "read");
  }

  canViewActivity(principal: Principal): boolean {
    if (this.isAdmin(principal)) return true;
    if (this.isMember(principal) && principal.user) {
      return this.resolveForMember(principal.user).showActivity;
    }
    return hasScope(principal.scopes, "read");
  }

  canSpeak(principal: Principal): boolean {
    if (this.isAdmin(principal)) return true;
    if (this.isMember(principal) && principal.user) {
      return this.resolveForMember(principal.user).allowSpeech;
    }
    return hasScope(principal.scopes, "notify");
  }

  filterLinks(principal: Principal, links: readonly HubLink[] = this.links): HubLink[] {
    if (!this.isMember(principal) || !principal.user) return [...links];
    const hidden = new Set(this.resolveForMember(principal.user).hiddenLinks);
    return links.filter((link) => !hidden.has(link.url));
  }

  capabilitiesFor(principal: Principal): HubCapabilities {
    const plugins: Record<string, "read" | "control"> = {};
    for (const id of this.pluginIds) {
      const level = this.pluginAccess(principal, id);
      if (level !== "none") plugins[id] = level;
    }
    return {
      admin: this.isAdmin(principal),
      system: this.canViewSystem(principal),
      activity: this.canViewActivity(principal),
      speech: this.canSpeak(principal),
      plugins,
    };
  }
}

function cleanOverrides(overrides: UserPermissionOverrides): UserPermissionOverrides | null {
  const cleaned: UserPermissionOverrides = {};
  if (overrides.plugins && Object.keys(overrides.plugins).length > 0) {
    cleaned.plugins = { ...overrides.plugins };
  }
  if (overrides.showSystemSection !== undefined) {
    cleaned.showSystemSection = overrides.showSystemSection;
  }
  if (overrides.showActivity !== undefined) {
    cleaned.showActivity = overrides.showActivity;
  }
  if (overrides.allowSpeech !== undefined) {
    cleaned.allowSpeech = overrides.allowSpeech;
  }
  if (overrides.hiddenLinks !== undefined) {
    cleaned.hiddenLinks = [...new Set(overrides.hiddenLinks)];
  }
  return Object.keys(cleaned).length > 0 ? cleaned : null;
}

function unionPermissions(
  list: readonly MemberPermissions[],
  pluginIds: readonly string[],
  links: readonly HubLink[],
): MemberPermissions {
  const plugins: Record<string, PluginAccessLevel> = {};
  for (const id of pluginIds) {
    let best: PluginAccessLevel = "none";
    for (const entry of list) {
      const level = entry.plugins[id] ?? "none";
      if (ACCESS_RANK[level] > ACCESS_RANK[best]) best = level;
    }
    plugins[id] = best;
  }
  const hiddenSets = list.map((entry) => new Set(entry.hiddenLinks));
  const hiddenLinks = links
    .map((link) => link.url)
    .filter((url) => hiddenSets.every((hidden) => hidden.has(url)));

  return {
    plugins,
    showSystemSection: list.some((entry) => entry.showSystemSection),
    showActivity: list.some((entry) => entry.showActivity),
    allowSpeech: list.some((entry) => entry.allowSpeech),
    hiddenLinks,
  };
}
