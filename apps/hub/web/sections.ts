import {
  Cctv,
  Clapperboard,
  LayoutDashboard,
  type LucideIcon,
  Server,
  Shield,
  SlidersHorizontal,
} from "lucide-react";

export type SectionId = "overview" | "devices" | "cameras" | "media" | "system" | "admin";

export interface Section {
  id: SectionId;
  label: string;
  icon: LucideIcon;
  /** Kept out of the phone bottom tab bar (which stays <= 5 tabs); reached from Account menu or System. */
  desktopOnlyTab?: boolean;
}

export const SECTIONS: Section[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "devices", label: "Devices", icon: SlidersHorizontal },
  { id: "cameras", label: "Cameras", icon: Cctv },
  { id: "media", label: "Media", icon: Clapperboard },
  { id: "system", label: "System", icon: Server },
  { id: "admin", label: "Admin", icon: Shield, desktopOnlyTab: true },
];

export const sectionUrl = (id: SectionId) => `#/${id}`;
