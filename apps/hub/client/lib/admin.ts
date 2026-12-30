import type { HubLink, MemberPermissions, PluginAccessLevel } from "../../server/types.js";
import type { SectionId } from "../sections";

const PLUGIN_LABELS: Record<string, string> = {
  "homekit-thermostat": "Thermostat",
  matter: "Lights & Blinds",
  "vangogh-diffuser": "Scent Diffuser",
  alexa: "Echo Speakers",
  frigate: "Cameras",
  "gate-lock": "Gate Lock",
  sunpower: "Solar Energy",
  media: "Media Pipeline",
  "notion-tasks": "Notion Tasks",
  unifi: "UniFi Network",
  "proxmox-ve": "Proxmox VE",
  "proxmox-backup": "Proxmox Backups",
  "nut-ups": "UPS Battery",
  kubernetes: "Kubernetes",
};

const HOME_CONTROL_PLUGINS = new Set(["homekit-thermostat", "matter", "vangogh-diffuser", "alexa"]);
const HOME_READ_PLUGINS = new Set(["frigate", "sunpower", "media"]);
const INFRA_LINK_LABELS = new Set(["radarr", "sonarr", "prowlarr"]);
const SECTION_ORDER: SectionId[] = ["devices", "cameras", "solar", "media", "overview", "system"];

export const PRESETS = {
  home: { label: "Home only", message: "Applied Home-only preset" },
  "view-all": { label: "View all", message: "Applied View-all preset" },
  full: { label: "Full access", message: "Applied Full-access preset" },
};
export type AccessPreset = keyof typeof PRESETS;

export function pluginLabel(id: string): string {
  return PLUGIN_LABELS[id] ?? id;
}

function presetLevel(preset: AccessPreset, id: string): PluginAccessLevel {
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
    showSystemSection: preset !== "home",
    showActivity: true,
    allowSpeech: true,
    hiddenLinks:
      preset === "home"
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
