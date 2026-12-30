import type {
  FrigateActivity,
  FrigateEventSummary,
  FrigateRecordedEvent,
  FrigateSnapshotSummary,
} from "../types.js";

export interface FeedEvent {
  id: string;
  camera: string;
  label: string;
  subLabel: string | null;
  startTime: string;
  endTime: string | null;
  announced: boolean;
  /** Whether Frigate has the event, and with it possibly a recording. */
  recorded: boolean;
  thumbnail: string | null;
  snapshot: string | null;
  clip: string | null;
}

const PLUGIN_URL = "/api/plugins/frigate/";
/** How long Frigate may take to list an event that it has already announced over MQTT. */
const UNLISTED_MS = 2 * 60_000;
const TIMELINE_MARGIN_S = 10;

const toPluginPath = (url: string) => url.replace(PLUGIN_URL, "");

export function snapshotPath({ camera, label, version }: FrigateSnapshotSummary): string {
  return `snapshots/${encodeURIComponent(camera)}/${encodeURIComponent(label)}?v=${version}`;
}

export function fromRecording(event: FrigateRecordedEvent, announced = false): FeedEvent {
  const { id, camera, label, subLabel, startTime, endTime } = event;
  return {
    id,
    camera,
    label,
    subLabel,
    startTime,
    endTime,
    announced,
    recorded: true,
    thumbnail: toPluginPath(event.thumbnailUrl),
    snapshot: event.snapshotUrl && toPluginPath(event.snapshotUrl),
    clip: event.clipUrl && toPluginPath(event.clipUrl),
  };
}

function fromActivity(event: FrigateEventSummary, image: string | null): FeedEvent {
  const { id, camera, label, subLabel = null, receivedAt, announced } = event;
  return {
    id,
    camera,
    label,
    subLabel,
    startTime: receivedAt,
    endTime: null,
    announced,
    recorded: false,
    thumbnail: image,
    snapshot: image,
    clip: null,
  };
}

/** Lists Frigate's events, or without them the ones seen over MQTT, newest first. */
export function listEvents(
  recorded: FrigateRecordedEvent[] | null,
  activity: FrigateActivity | null,
  nowMs: number,
): FeedEvent[] {
  const seen = activity?.events ?? [];
  const announced = new Set(seen.filter((event) => event.announced).map(({ id }) => id));
  const listed = new Set(recorded?.map(({ id }) => id));
  const pictured = new Set<string>();

  const unlisted = seen
    .map((event) => {
      // MQTT only has the latest snapshot of each camera and label.
      const key = `${event.camera}/${event.label}`;
      const snapshot = pictured.has(key)
        ? undefined
        : activity?.snapshots.find((s) => `${s.camera}/${s.label}` === key);
      pictured.add(key);
      return fromActivity(event, snapshot ? snapshotPath(snapshot) : null);
    })
    .filter(
      ({ id, startTime }) =>
        !recorded || (!listed.has(id) && nowMs - Date.parse(startTime) < UNLISTED_MS),
    );

  return [
    ...unlisted,
    ...(recorded ?? []).map((event) => fromRecording(event, announced.has(event.id))),
  ];
}

export function timelinePath(
  { camera, startTime, endTime }: Pick<FeedEvent, "camera" | "startTime" | "endTime">,
  nowMs: number,
): string {
  const now = Math.floor(nowMs / 1000);
  const start = Math.floor(Date.parse(startTime) / 1000) - TIMELINE_MARGIN_S;
  const end = endTime ? Math.ceil(Date.parse(endTime) / 1000) + TIMELINE_MARGIN_S : now;
  return `cameras/${camera}/vod/start/${start}/end/${Math.max(start + 1, Math.min(end, now))}/master.m3u8`;
}

/** What Frigate hears, or calls by a name that says little to anyone else. */
const NAMES: Record<string, string> = {
  doorbell: "Doorbell ring",
  on_demand: "Saved by hand",
  bark: "Barking",
  speech: "Voices",
  yell: "Shouting",
  scream: "Screaming",
  fire_alarm: "Smoke alarm",
};

/** Frigate keeps a person's name as it was typed in for a folder. */
export const personName = (subLabel: string): string => subLabel.replaceAll("_", " ");

/** Known people go by their name, and other names say more about what was seen. */
export function describeEvent({ label, subLabel }: Pick<FeedEvent, "label" | "subLabel">): string {
  if (label === "person" && subLabel) return personName(subLabel);
  if (Object.hasOwn(NAMES, label)) return NAMES[label];
  const name = label.charAt(0).toUpperCase() + label.slice(1).replaceAll("_", " ");
  return subLabel ? `${name} (${subLabel})` : name;
}
