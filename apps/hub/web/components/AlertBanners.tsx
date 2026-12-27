import { ChevronRight, TriangleAlert } from "lucide-react";
import type { HubAlert } from "../../server/types.js";
import { findPluginSection, findPluginUi } from "../plugin";
import { sectionUrl } from "../sections";

export function AlertBanners({ alerts }: { alerts: HubAlert[] }) {
  if (alerts.length === 0) return null;
  return (
    <div className="alerts-stack">
      {alerts.map(({ plugin, message }) => {
        const Icon = findPluginUi(plugin)?.icon ?? TriangleAlert;
        const href = sectionUrl(findPluginSection(plugin));
        return (
          <div key={`${plugin}:${message}`} role="alert">
            <a href={href} className="alert-banner">
              <span className="alert-banner-main">
                <Icon size={16} />
                <span>{message}</span>
              </span>
              <ChevronRight size={15} aria-hidden="true" />
            </a>
          </div>
        );
      })}
    </div>
  );
}
