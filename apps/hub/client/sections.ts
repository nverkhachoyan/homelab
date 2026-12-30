import {
  Cctv,
  Clapperboard,
  LayoutDashboard,
  type LucideIcon,
  Server,
  Shield,
  SlidersHorizontal,
  Sun,
} from "lucide-react-native";

export type SectionId = "overview" | "devices" | "cameras" | "solar" | "media" | "system" | "admin";

export interface Section {
  id: SectionId;
  label: string;
  icon: LucideIcon;
  /** Reached some other way on phones, where only five tabs fit. */
  desktopOnlyTab?: boolean;
}

export const SECTIONS: Section[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "devices", label: "Devices", icon: SlidersHorizontal },
  { id: "cameras", label: "Cameras", icon: Cctv },
  { id: "solar", label: "Solar", icon: Sun },
  { id: "media", label: "Media", icon: Clapperboard, desktopOnlyTab: true },
  { id: "system", label: "System", icon: Server },
  { id: "admin", label: "Admin", icon: Shield, desktopOnlyTab: true },
];

type TabId = Exclude<SectionId, "media">;
export type SectionHref = `/${TabId}` | "/overview/media";

export const hasOwnTab = (id: SectionId): id is TabId => id !== "media";

export const sectionHref = (id: SectionId): SectionHref =>
  hasOwnTab(id) ? `/${id}` : `/overview/${id}`;
