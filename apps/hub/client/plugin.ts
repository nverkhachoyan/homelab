import type { LucideIcon } from "lucide-react-native";
import type { ComponentType } from "react";
import { PLUGIN_SECTION_FALLBACK } from "./lib/pluginSections";
import type { SectionId } from "./sections";

export interface PluginUi {
  icon: LucideIcon;
  section: SectionId;
  cards: ComponentType[];
  tiles?: ComponentType[];
}

const modules = require.context("../plugins", true, /^\.\/[^/]+\/ui\.tsx$/);
const available = new Set(modules.keys());

export function findPluginUi(id: string): PluginUi | undefined {
  const key = `./${id}/ui.tsx`;
  return available.has(key) ? modules<{ default: PluginUi }>(key).default : undefined;
}

export function findPluginSection(id: string): SectionId {
  return findPluginUi(id)?.section ?? PLUGIN_SECTION_FALLBACK[id] ?? "system";
}
