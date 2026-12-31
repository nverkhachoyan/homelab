import type { LucideIcon } from "lucide-react-native";
import type { ComponentType } from "react";
import type { HomePlace } from "./lib/home";
import type { SectionId } from "./sections";

export interface PluginUi {
  label?: string;
  icon: LucideIcon;
  section: SectionId;
  cards: ComponentType[];
  home?: Partial<Record<HomePlace, ComponentType>>;
  homeSays?(alert: string): boolean;
  /** Optional plugin-owned settings UI rendered inside Settings -> Plugins -> <plugin>. */
  settings?: ComponentType;
}

const modules = require.context("../plugins", true, /^\.\/[^/]+\/ui\.tsx$/);
const available = new Set(modules.keys());

export function findPluginUi(id: string): PluginUi | undefined {
  const key = `./${id}/ui.tsx`;
  return available.has(key) ? modules<{ default: PluginUi }>(key).default : undefined;
}

export function findPluginSection(id: string): SectionId {
  return findPluginUi(id)?.section ?? "system";
}

export function findPluginLabel(id: string): string {
  return findPluginUi(id)?.label ?? id;
}
