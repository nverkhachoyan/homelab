import { z } from "zod";
import { hasScope } from "./auth.js";
import type { AuthScope } from "./config.js";
import type { Store } from "./store.js";
import type {
  AuthUser,
  HubCapabilities,
  HubLink,
  MemberPermissions,
  PluginAccessLevel,
} from "./types.js";

const DEFAULT_CONTROL_PLUGINS = new Set([
  "homekit-thermostat",
  "matter",
  "vangogh-diffuser",
  "alexa",
]);

const DEFAULT_READ_PLUGINS = new Set(["frigate", "sunpower", "media"]);

const DEFAULT_HIDDEN_LINK_LABELS = new Set(["radarr", "sonarr", "prowlarr"]);

export const pluginAccessLevelSchema = z.enum(["none", "read", "control"]);

export const memberPermissionsSchema = z.object({
  plugins: z.record(z.string().min(1), pluginAccessLevelSchema),
  showSystemSection: z.boolean(),
  showActivity: z.boolean(),
  allowSpeech: z.boolean(),
  hiddenLinks: z.array(z.string()),
});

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

export interface Principal {
  user?: AuthUser;
  scopes: readonly AuthScope[];
}

export class PermissionManager {
  private current: MemberPermissions;

  constructor(
    private readonly pluginIds: readonly string[],
    private readonly links: readonly HubLink[],
    private readonly store?: Store<MemberPermissions>,
    private readonly onChange?: () => void,
  ) {
    const defaults = buildDefaultPermissions(pluginIds, links);
    const saved = this.store?.read();
    if (saved) {
      const parsed = memberPermissionsSchema.safeParse(saved);
      if (parsed.success) {
        this.current = {
          ...defaults,
          ...parsed.data,
          plugins: { ...defaults.plugins, ...parsed.data.plugins },
        };
        return;
      }
    }
    this.current = defaults;
  }

  getMemberPermissions(): MemberPermissions {
    const plugins: Record<string, PluginAccessLevel> = {};
    for (const id of this.pluginIds) {
      plugins[id] = this.current.plugins[id] ?? defaultPluginAccess(id);
    }
    return {
      plugins,
      showSystemSection: this.current.showSystemSection,
      showActivity: this.current.showActivity,
      allowSpeech: this.current.allowSpeech,
      hiddenLinks: [...this.current.hiddenLinks],
    };
  }

  updateMemberPermissions(next: MemberPermissions): MemberPermissions {
    const normalized: MemberPermissions = {
      plugins: { ...this.current.plugins, ...next.plugins },
      showSystemSection: next.showSystemSection,
      showActivity: next.showActivity,
      allowSpeech: next.allowSpeech,
      hiddenLinks: [...new Set(next.hiddenLinks)],
    };
    this.current = normalized;
    this.store?.write(normalized);
    this.onChange?.();
    return this.getMemberPermissions();
  }

  isAdmin(principal: Principal): boolean {
    return hasScope(principal.scopes, "admin");
  }

  private isMember(principal: Principal): boolean {
    return !this.isAdmin(principal) && principal.user?.role === "member";
  }

  pluginAccess(principal: Principal, pluginId: string): PluginAccessLevel {
    if (this.isAdmin(principal)) return "control";
    if (this.isMember(principal)) {
      return this.current.plugins[pluginId] ?? defaultPluginAccess(pluginId);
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
    if (this.isMember(principal)) return this.current.showSystemSection;
    return hasScope(principal.scopes, "read");
  }

  canViewActivity(principal: Principal): boolean {
    if (this.isAdmin(principal)) return true;
    if (this.isMember(principal)) return this.current.showActivity;
    return hasScope(principal.scopes, "read");
  }

  canSpeak(principal: Principal): boolean {
    if (this.isAdmin(principal)) return true;
    if (this.isMember(principal)) return this.current.allowSpeech;
    return hasScope(principal.scopes, "notify");
  }

  filterLinks(principal: Principal, links: readonly HubLink[] = this.links): HubLink[] {
    if (!this.isMember(principal)) return [...links];
    const hidden = new Set(this.current.hiddenLinks);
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
