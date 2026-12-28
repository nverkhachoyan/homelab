import type { SectionId } from "../sections";

/** Places plugins that have no ui.tsx yet. */
export const PLUGIN_SECTION_FALLBACK: Record<string, SectionId> = {
  "homekit-thermostat": "devices",
  matter: "devices",
  "vangogh-diffuser": "devices",
  alexa: "devices",
  frigate: "cameras",
  media: "media",
  "notion-tasks": "overview",
};
