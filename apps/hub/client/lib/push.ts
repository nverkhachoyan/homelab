import type { SectionHref } from "../sections";

const PUSH_PAGES: readonly SectionHref[] = [
  "/overview",
  "/devices",
  "/cameras",
  "/media",
  "/system",
  "/admin",
];

/** The page a notification asks to open, or null if it is not one of the app's own. */
export function pushTarget(data: unknown): SectionHref | null {
  if (typeof data !== "object" || data === null || !("url" in data)) return null;
  return PUSH_PAGES.find((page) => page === data.url) ?? null;
}
