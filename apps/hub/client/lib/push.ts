import type { SectionHref } from "../sections";
import { normalizeHubUrl } from "./auth.ts";

// The iOS notification extension reads these names too, in `targets/notification-service/`.
export const PUSH_PREVIEW_KEYCHAIN_KEY = "hub-push-preview";
export const PUSH_PREVIEW_KEYCHAIN_SERVICE = "me.nverk.hub.push-preview";

/** What the extension needs to fetch a picture, or null if there is nothing usable to keep. */
export function serializePushPreviewCredential(
  hubUrl: string,
  snapshotToken: string,
): string | null {
  const normalized = normalizeHubUrl(hubUrl);
  if (!normalized || !snapshotToken) return null;
  return JSON.stringify({ hubUrl: normalized, snapshotToken });
}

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
