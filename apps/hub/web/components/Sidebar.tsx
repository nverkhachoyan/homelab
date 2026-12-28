import { Activity, ExternalLink } from "lucide-react";
import type { HubLink } from "../../server/types.js";
import { type Section, type SectionId, sectionUrl } from "../sections";

export type SectionHealth = "warn" | "err";

interface SidebarProps {
  title: string;
  sections: Section[];
  current: SectionId;
  /** Sections with an active warning or error. */
  health: Map<SectionId, SectionHealth>;
  links: HubLink[];
}

/** A sidebar on wide screens. On phones only the sections remain, as a tab bar at the bottom. */
export function Sidebar({ title, sections, current, health, links }: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="logo">
          <Activity size={15} />
        </span>
        {title}
      </div>

      <nav className="tabs" aria-label="Sections">
        {sections.map(({ id, label, icon: Icon, desktopOnlyTab }, index) => {
          const state = health.get(id);
          return (
            <a
              key={id}
              href={sectionUrl(id)}
              className={`tab${desktopOnlyTab ? " desktop-only-tab" : ""}`}
              aria-current={id === current ? "page" : undefined}
            >
              <span className="tab-icon">
                <Icon size={18} />
                {state && (
                  <span
                    className={`dot ${state}`}
                    role="img"
                    aria-label={state === "err" ? "Has an error" : "Has a warning"}
                  />
                )}
              </span>
              {label}
              <span className="kbd tab-shortcut" aria-hidden="true">
                {index + 1}
              </span>
            </a>
          );
        })}
      </nav>

      {links.length > 0 && (
        <nav className="sidebar-links" aria-label="Services">
          <span className="sub-label">Services</span>
          {links.map(({ label, url }) => (
            <a key={url} href={url} target="_blank" rel="noreferrer">
              {label}
              <ExternalLink size={12} />
            </a>
          ))}
        </nav>
      )}
    </aside>
  );
}
