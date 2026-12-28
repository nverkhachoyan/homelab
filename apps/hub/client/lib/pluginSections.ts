import type { SectionId } from "../sections";

/** Places plugins that have no ui.tsx yet. */
export const PLUGIN_SECTION_FALLBACK: Record<string, SectionId> = {
  matter: "devices",
  alexa: "devices",
  frigate: "cameras",
  media: "media",
  "notion-tasks": "overview",
};
