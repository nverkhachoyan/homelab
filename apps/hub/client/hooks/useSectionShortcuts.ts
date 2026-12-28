import { router } from "expo-router";
import { useEffect } from "react";
import { Platform } from "react-native";
import { type Section, sectionHref } from "../sections";
import { useRefreshAll } from "./usePolling";

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;
}

export function useSectionShortcuts(sections: Section[]): void {
  const refreshAll = useRefreshAll();
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isEditableTarget(event.target)) return;
      if (event.key.toLowerCase() === "r") {
        event.preventDefault();
        refreshAll();
        return;
      }
      const section = sections[Number(event.key) - 1];
      if (!section) return;
      event.preventDefault();
      router.navigate(sectionHref(section.id));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sections, refreshAll]);
}
