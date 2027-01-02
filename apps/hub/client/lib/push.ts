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
const RESERVED = new Set([
  "url",
  "snapshotUrl",
  "snapshotPath",
  "snapshotFallbackPath",
  "previewPath",
  "alertId",
  "snoozeAlertId",
  "hubRich",
  "categoryId",
  "title",
  "body",
  "urgent",
  "channelId",
]);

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

/** The buttons of a notification. `modules/hub-notifications` knows the background ones too. */
export const PUSH_ACTIONS = {
  watchLive: "watch_live",
  viewEvent: "view_event",
  snooze15m: "snooze_15m",
  unlockGate: "unlock_gate",
  dismiss: "dismiss",
} as const;

/** The sets of buttons, by the `categoryId` that the hub puts on a push. */
export const PUSH_CATEGORIES = {
  doorbell: "frigate-doorbell",
  doorbellGate: "frigate-doorbell-gate",
  person: "frigate-person",
  hubAlert: "hub-alert",
} as const;

/** What `expo-notifications` and iOS itself call a tap on the notification. */
const DEFAULT_ACTIONS = new Set([
  "expo.modules.notifications.actions.DEFAULT",
  "com.apple.UNNotificationDefaultActionIdentifier",
]);
const SNOOZE_MINUTES = 15;
/** The hub snoozes the people alert one camera at a time. */
const PEOPLE_ALERT = "frigate/people";

/** What a ring's "Unlock Gate" button was pressed about. */
export interface GateUnlockRequest {
  camera?: string;
  label?: string;
  eventId?: string;
}

/** What to do about a touched notification or one of its buttons. */
export type NotificationAction =
  | { kind: "navigate"; target: PushTarget }
  /** Only ever asks. Unlocking takes another press in the app. */
  | ({ kind: "confirm-gate-unlock" } & GateUnlockRequest)
  | { kind: "snooze"; alertId: string; scope?: string; durationMinutes: number }
  | { kind: "dismiss"; id: string }
  | { kind: "ignore" };

const IGNORE: NotificationAction = { kind: "ignore" };

const cameras = (params: Record<string, string>): NotificationAction => ({
  kind: "navigate",
  target: { pathname: "/cameras", params },
});

/** The non-empty strings among `names`, without the keys of the rest. */
function textsOf<Name extends string>(
  data: object,
  ...names: Name[]
): Partial<Record<Name, string>> {
  const found: Partial<Record<Name, string>> = {};
  for (const name of names) {
    const value = (data as Record<string, unknown>)[name];
    if (typeof value === "string" && value) found[name] = value;
  }
  return found;
}

export function resolveNotificationAction(
  actionIdentifier: string | undefined,
  data: unknown,
): NotificationAction {
  if (!actionIdentifier || DEFAULT_ACTIONS.has(actionIdentifier)) {
    const target = pushTarget(data);
    return target ? { kind: "navigate", target } : IGNORE;
  }
  if (typeof data !== "object" || data === null) return IGNORE;
  switch (actionIdentifier) {
    case PUSH_ACTIONS.watchLive: {
      if ("url" in data && !pushTarget(data)) return IGNORE;
      // What `CamerasScreen` takes for a ring: the camera, live.
      return cameras({ ...textsOf(data, "camera"), label: "doorbell", live: "1" });
    }
    case PUSH_ACTIONS.viewEvent: {
      const params = textsOf(data, "camera", "eventId");
      return params.camera || params.eventId ? cameras(params) : IGNORE;
    }
    case PUSH_ACTIONS.unlockGate:
      return { kind: "confirm-gate-unlock", ...textsOf(data, "camera", "label", "eventId") };
    case PUSH_ACTIONS.snooze15m: {
      const { snoozeAlertId, camera } = textsOf(data, "snoozeAlertId", "camera");
      if (!snoozeAlertId) return IGNORE;
      return {
        kind: "snooze",
        alertId: snoozeAlertId,
        ...(snoozeAlertId === PEOPLE_ALERT && camera ? { scope: camera } : {}),
        durationMinutes: SNOOZE_MINUTES,
      };
    }
    case PUSH_ACTIONS.dismiss: {
      const { alertId } = textsOf(data, "alertId");
      return alertId ? { kind: "dismiss", id: alertId } : IGNORE;
    }
    default:
      return IGNORE;
  }
}
