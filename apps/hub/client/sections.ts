import {
  Cctv,
  Clapperboard,
  LayoutDashboard,
  type LucideIcon,
  Server,
  Settings,
  SlidersHorizontal,
  Sun,
} from "lucide-react-native";

export type SectionId =
  "overview" | "devices" | "cameras" | "solar" | "media" | "system" | "settings";

export interface Section {
  id: SectionId;
  label: string;
  icon: LucideIcon;
  /** Reached outside the phone bottom tab bar, where only five tabs fit. */
  desktopOnlyTab?: boolean;
}

export const SECTIONS: Section[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "devices", label: "Devices", icon: SlidersHorizontal },
  { id: "cameras", label: "Cameras", icon: Cctv },
  { id: "solar", label: "Solar", icon: Sun },
  { id: "media", label: "Media", icon: Clapperboard, desktopOnlyTab: true },
  { id: "system", label: "System", icon: Server },
  { id: "settings", label: "Settings", icon: Settings, desktopOnlyTab: true },
];

export function sectionLabel(id: SectionId, fallback: string = id): string {
  return SECTIONS.find((section) => section.id === id)?.label ?? fallback;
}

type TabId = Exclude<SectionId, "media" | "settings">;
export type SectionHref = `/${TabId}` | "/overview/media" | "/settings";

export const hasOwnTab = (id: SectionId): id is TabId => id !== "media" && id !== "settings";

export const sectionHref = (id: SectionId): SectionHref => {
  if (id === "settings") return "/settings";
  return hasOwnTab(id) ? `/${id}` : `/overview/${id}`;
};
