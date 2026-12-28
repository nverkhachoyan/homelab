import {
  Cctv,
  Clapperboard,
  LayoutDashboard,
  type LucideIcon,
  Server,
  Shield,
  SlidersHorizontal,
} from "lucide-react-native";

export type SectionId = "overview" | "devices" | "cameras" | "media" | "system" | "admin";

export interface Section {
  id: SectionId;
  label: string;
  icon: LucideIcon;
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

export type SectionHref = `/${SectionId}`;

export const sectionHref = (id: SectionId): SectionHref => `/${id}`;
