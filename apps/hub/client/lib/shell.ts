import type { HubStatus } from "../../server/types.js";
import type { Section, SectionId } from "../sections";

export type SectionHealth = "warn" | "err";
type FindSection = (plugin: string) => SectionId;

export function visibleSections(
  sections: Section[],
  status: HubStatus | null,
  findSection: FindSection,
): Section[] {
  if (!status) return sections.filter(({ id }) => id !== "settings");
  const used = new Set(
    status.plugins
      .filter(({ showCards, error }) => showCards !== false || Boolean(error))
      .map(({ id }) => findSection(id)),
  );
  return sections.filter(({ id }) => {
    if (id === "overview") return true;
    if (id === "settings") return Boolean(status.user || status.capabilities?.admin);
    if (id === "system") return status.capabilities?.system !== false;
    return used.has(id);
  });
}

export function sectionHealth(
  status: HubStatus | null,
  findSection: FindSection,
): Map<SectionId, SectionHealth> {
  const health = new Map<SectionId, SectionHealth>();
  const report = (section: SectionId, level: SectionHealth) => {
    if (level === "err" || !health.has(section)) health.set(section, level);
  };
  for (const { id, error, pill, alertsDismissed } of status?.plugins ?? []) {
    if (error) report(findSection(id), "err");
    else if (alertsDismissed) continue;
    else if (pill?.tone === "err") report(findSection(id), "err");
    else if (pill?.tone === "warn") report(findSection(id), "warn");
  }
  for (const { plugin } of status?.alerts ?? []) report(findSection(plugin), "warn");
  if (status?.mqttConnected === false) report("system", "err");
  return health;
}
