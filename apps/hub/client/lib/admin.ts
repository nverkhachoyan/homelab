import type {
  AccessRole,
  AdminOverviewResponse,
  AdminPluginSummary,
  AdminUserSummary,
  HubLink,
  MemberPermissions,
  PluginAccessLevel,
  UserPermissionOverrides,
} from "../../server/types.js";
import type { SectionId } from "../sections";

const HOME_CONTROL_PLUGINS = new Set(["homekit-thermostat", "matter", "vangogh-diffuser", "alexa"]);
const HOME_READ_PLUGINS = new Set(["frigate", "sunpower", "media"]);
const INFRA_LINK_LABELS = new Set(["radarr", "sonarr", "prowlarr"]);
const SECTION_ORDER: SectionId[] = ["devices", "cameras", "solar", "media", "overview", "system"];
const ACCESS_RANK: Record<PluginAccessLevel, number> = { none: 0, read: 1, control: 2 };

export const ACCESS_OPTIONS: ReadonlyArray<{ value: PluginAccessLevel; label: string }> = [
  { value: "none", label: "Off" },
  { value: "read", label: "View" },
  { value: "control", label: "Control" },
];

export const PRESETS = {
  none: { label: "No access", message: "Cleared all access" },
  home: { label: "Home only", message: "Applied Home-only preset" },
  "view-all": { label: "View all", message: "Applied View-all preset" },
  full: { label: "Full access", message: "Applied Full-access preset" },
};
export type AccessPreset = keyof typeof PRESETS;

export function accessLevelLabel(level: PluginAccessLevel): string {
  return ACCESS_OPTIONS.find((option) => option.value === level)?.label ?? level;
}

function presetLevel(preset: AccessPreset, id: string): PluginAccessLevel {
  if (preset === "none") return "none";
  if (preset === "full" || HOME_CONTROL_PLUGINS.has(id)) return "control";
  return preset === "view-all" || HOME_READ_PLUGINS.has(id) ? "read" : "none";
}

export function presetPermissions(
  preset: AccessPreset,
  plugins: string[],
  links: HubLink[],
): MemberPermissions {
  return {
    plugins: Object.fromEntries(plugins.map((id) => [id, presetLevel(preset, id)])),
    showSystemSection: preset === "view-all" || preset === "full",
    showActivity: preset !== "none",
    allowSpeech: preset !== "none",
    hiddenLinks:
      preset === "none"
        ? links.map(({ url }) => url)
        : preset === "home"
          ? links
              .filter(({ label }) => INFRA_LINK_LABELS.has(label.trim().toLowerCase()))
              .map(({ url }) => url)
          : [],
  };
}

export function groupPlugins(
  plugins: string[],
  findSection: (plugin: string) => SectionId,
): Array<{ section: SectionId; ids: string[] }> {
  return SECTION_ORDER.map((section) => ({
    section,
    ids: plugins.filter((id) => findSection(id) === section),
  })).filter(({ ids }) => ids.length > 0);
}

/** Resolves a member's effective plugin level from their Pocket ID groups (before user overrides). */
export function resolveInheritedPluginLevel(
  groups: readonly string[],
  roles: readonly AccessRole[],
  pluginId: string,
): PluginAccessLevel {
  const byId = new Map(roles.map((role) => [role.id, role]));
  const matched = groups
    .map((group) => byId.get(group))
    .filter((role): role is AccessRole => Boolean(role && role.source === "oidc"));
  const effective = matched.length > 0 ? matched : roles.filter((role) => role.id === "default");
  let best: PluginAccessLevel = "none";
  for (const role of effective) {
    const level = role.permissions.plugins[pluginId] ?? "none";
    if (ACCESS_RANK[level] > ACCESS_RANK[best]) best = level;
  }
  return best;
}

/** The members a role applies to. The built-in one is for those without a Pocket ID group. */
export function membersOfRole(
  role: AccessRole,
  { roles, users }: Pick<AdminOverviewResponse, "roles" | "users">,
): AdminUserSummary[] {
  const members = users.filter((user) => user.role !== "admin");
  if (role.source !== "builtin") return members.filter((user) => user.groups.includes(role.id));
  const known = new Set(roles.filter(({ source }) => source === "oidc").map(({ id }) => id));
  return members.filter((user) => !user.groups.some((group) => known.has(group)));
}

export type PluginOverrideChoice = "inherit" | PluginAccessLevel;
export type BoolOverrideChoice = "inherit" | "on" | "off";

export function toBoolChoice(value: boolean | undefined): BoolOverrideChoice {
  if (value === undefined) return "inherit";
  return value ? "on" : "off";
}

export function fromBoolChoice(choice: BoolOverrideChoice): boolean | undefined {
  if (choice === "inherit") return undefined;
  return choice === "on";
}

export function hasPluginOverride(
  overrides: UserPermissionOverrides | undefined,
  pluginId: string,
): boolean {
  return Boolean(overrides?.plugins && pluginId in overrides.plugins);
}

/** Hidden links do not count, because the person's settings page cannot change them. */
export function hasAnyOverride(overrides: UserPermissionOverrides): boolean {
  return (
    Object.keys(overrides.plugins ?? {}).length > 0 ||
    overrides.showSystemSection !== undefined ||
    overrides.showActivity !== undefined ||
    overrides.allowSpeech !== undefined
  );
}

export function withPluginChoice(
  overrides: UserPermissionOverrides,
  pluginId: string,
  choice: PluginOverrideChoice,
): UserPermissionOverrides {
  const plugins = { ...overrides.plugins };
  if (choice === "inherit") delete plugins[pluginId];
  else plugins[pluginId] = choice;
  return { ...overrides, plugins };
}

export function countPluginOverrides(
  pluginId: string,
  userOverrides: Record<string, UserPermissionOverrides>,
): number {
  let count = 0;
  for (const override of Object.values(userOverrides)) {
    if (hasPluginOverride(override, pluginId)) count += 1;
  }
  return count;
}

export function summarizePluginRow(
  detail: AdminPluginSummary,
  roles: readonly AccessRole[],
  userOverrides: Record<string, UserPermissionOverrides>,
): string {
  const parts: string[] = [];
  if (detail.error) {
    parts.push("Failed to start");
  } else if (detail.activeAlerts > 0 && !detail.settings.muteAlerts) {
    parts.push(`${detail.activeAlerts} ${detail.activeAlerts === 1 ? "alert" : "alerts"}`);
  }

  const defaultRole = roles.find((role) => role.id === "default");
  if (defaultRole) {
    const level = defaultRole.permissions.plugins[detail.id] ?? "none";
    parts.push(`Default: ${accessLevelLabel(level)}`);
  }

  const overrides = countPluginOverrides(detail.id, userOverrides);
  if (overrides > 0) {
    parts.push(`${overrides} ${overrides === 1 ? "override" : "overrides"}`);
  }

  const flags: string[] = [];
  if (!detail.settings.showCards) flags.push("cards hidden");
  else if (!detail.settings.showOnOverview) flags.push("off Overview");
  if (detail.settings.muteAlerts) flags.push("alerts muted");
  if (detail.settings.muteVoice && detail.announces) flags.push("voice muted");
  if (detail.settings.muteActivity) flags.push("activity off");
  if (flags.length > 0) parts.push(flags.join(", "));

  return parts.join(" · ");
}

export function summarizeRole(role: AccessRole): string {
  const levels = Object.values(role.permissions.plugins);
  const control = levels.filter((level) => level === "control").length;
  const view = levels.filter((level) => level === "read").length;
  const parts: string[] = [];
  if (control > 0) parts.push(`${control} control`);
  if (view > 0) parts.push(`${view} view`);
  if (parts.length === 0) parts.push("No plugins");
  if (role.permissions.showSystemSection) parts.push("System");
  return parts.join(" · ");
}
