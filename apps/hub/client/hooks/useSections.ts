import { useContext, useMemo } from "react";
import { sectionHealth, visibleSections } from "../lib/shell";
import { findPluginSection } from "../plugin";
import { SECTIONS } from "../sections";
import { HubContext } from "./useHub";

export function useSections() {
  const status = useContext(HubContext);
  return useMemo(
    () => ({
      status,
      sections: visibleSections(SECTIONS, status, findPluginSection),
      health: sectionHealth(status, findPluginSection),
    }),
    [status],
  );
}
