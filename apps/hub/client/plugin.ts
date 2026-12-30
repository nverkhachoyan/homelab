import type { LucideIcon } from "lucide-react-native";
import type { ComponentType } from "react";
import type { HomePlace } from "./lib/home";
import type { SectionId } from "./sections";

export interface PluginUi {
  icon: LucideIcon;
  /** The page that holds the cards. */
  section: SectionId;
  cards: ComponentType[];
  /** What to show on the Overview, by the place it goes to. */
  home?: Partial<Record<HomePlace, ComponentType>>;
  /** Whether what it shows on the Overview already says this, so that nothing is said twice. */
  homeSays?(alert: string): boolean;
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
