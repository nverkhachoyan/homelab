import type { SectionHref } from "../sections";

const PUSH_PAGES: readonly SectionHref[] = [
  "/overview",
  "/devices",
  "/cameras",
  "/solar",
  "/overview/media",
  "/system",
  "/settings",
];
/** Set by the hub rather than meant for the page. */
const RESERVED = new Set(["url", "snapshotUrl"]);

export interface PushTarget {
  pathname: SectionHref;
  params: Record<string, string>;
}

/** The page a notification asks to open, or null if it is not one of the app's own. */
export function pushTarget(data: unknown): PushTarget | null {
  if (typeof data !== "object" || data === null || !("url" in data)) return null;
  const pathname = PUSH_PAGES.find((page) => page === data.url);
  if (!pathname) return null;
  const params = Object.entries(data).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string" && !RESERVED.has(entry[0]),
  );
  return { pathname, params: Object.fromEntries(params) };
}
