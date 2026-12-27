import { useEffect } from "react";
import { hubApi } from "./api";
import { AlertBanners } from "./components/AlertBanners";
import { Header } from "./components/Header";
import { SectionView } from "./components/SectionView";
import { type SectionHealth, Sidebar } from "./components/Sidebar";
import { useHash } from "./hooks/useHash";
import { HubContext } from "./hooks/useHub";
import { usePolling, useRefreshAll } from "./hooks/usePolling";
import { useTheme } from "./hooks/useTheme";
import { findPluginSection } from "./plugin";
import { SECTIONS, type SectionId, sectionUrl } from "./sections";

const REFRESH_MS = 15_000;

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export function App() {
  const { data: status, error, loading } = usePolling(hubApi.getStatus, REFRESH_MS);
  const refreshAll = useRefreshAll();
  const { preference: theme, cycleTheme } = useTheme();
  const hash = useHash();
  const hubTitle = status?.title ?? "Homelab Hub";
  const plugins = status?.plugins ?? [];

  const used = new Set(plugins.map(({ id }) => findPluginSection(id)));
  const sections = SECTIONS.filter(
    ({ id }) => !status || id === "overview" || id === "system" || used.has(id),
  );
  const current = sections.find(({ id }) => sectionUrl(id) === hash) ?? sections[0];

  const sectionHealth = new Map<SectionId, SectionHealth>();
  const bumpHealth = (section: SectionId, level: SectionHealth) => {
    if (level === "err" || !sectionHealth.has(section)) sectionHealth.set(section, level);
  };
  for (const plugin of plugins) {
    const section = findPluginSection(plugin.id);
    if (plugin.error || plugin.pill?.tone === "err") bumpHealth(section, "err");
    else if (plugin.pill?.tone === "warn") bumpHealth(section, "warn");
  }
  for (const alert of status?.alerts ?? []) {
    bumpHealth(findPluginSection(alert.plugin), "warn");
  }
  if (status?.mqttConnected === false) bumpHealth("system", "err");

  useEffect(() => {
    document.title = `${current.label} · ${hubTitle}`;
  }, [current.label, hubTitle]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll to top whenever the active section changes
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [current.id]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isEditableTarget(event.target)) return;
      if (event.key === "r" || event.key === "R") {
        event.preventDefault();
        refreshAll();
        return;
      }
      const index = Number(event.key) - 1;
      if (index >= 0 && index < sections.length) {
        event.preventDefault();
        window.location.hash = sectionUrl(sections[index].id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sections, refreshAll]);

  return (
    <div className="shell">
      <Sidebar
        title={hubTitle}
        sections={sections}
        current={current.id}
        health={sectionHealth}
        links={status?.links ?? []}
      />
      <div className="page">
        <Header
          title={current.label}
          status={status}
          error={error}
          refreshing={loading}
          theme={theme}
          onCycleTheme={cycleTheme}
        />
        {status && (
          <HubContext value={status}>
            <AlertBanners alerts={status.alerts} />
            <SectionView key={current.id} section={current.id} status={status} />
          </HubContext>
        )}
      </div>
    </div>
  );
}
