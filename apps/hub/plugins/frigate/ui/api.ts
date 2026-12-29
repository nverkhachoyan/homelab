import type { ImageURISource } from "react-native";
import { pluginApi } from "../../../client/sdk";
import type {
  FrigateActivity,
  FrigateCameras,
  FrigatePreviews,
  FrigateRecordedDays,
  FrigateRecordedEvent,
  FrigateRecordedEvents,
  FrigateRecordings,
} from "../types.js";
import type { Day } from "./history";

const api = pluginApi("frigate");

export const TOPIC = { topic: "frigate" };
export const REFRESH_MS = 60_000;
export const CAMERAS_REFRESH_MS = 60_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

export const getActivity = () => api.get<FrigateActivity>("activity");
export const getCameras = () => api.get<FrigateCameras>("cameras");
export const getEvent = (id: string) => api.get<FrigateRecordedEvent>(`events/${id}`);

/** Polling needs the same function on every render. */
function remember<Key, Result>(create: (key: Key) => () => Promise<Result>) {
  const known = new Map<Key, () => Promise<Result>>();
  return (key: Key) => {
    const fetcher = known.get(key) ?? create(key);
    known.set(key, fetcher);
    return fetcher;
  };
}

async function listEventsBetween(start: number, end: number): Promise<FrigateRecordedEvent[]> {
  const events: FrigateRecordedEvent[] = [];
  let before = end / 1000;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query = `events?limit=${PAGE_SIZE}&after=${start / 1000}&before=${before}`;
    const { events: found } = await api.get<FrigateRecordedEvents>(query);
    events.push(...found);
    if (found.length < PAGE_SIZE) break;
    before = Date.parse(found[found.length - 1].startTime) / 1000;
  }
  return events;
}

type Bounds = Pick<Day, "start" | "end">;

/** One fetcher for every day, and for every camera if there is one. */
function perDay<Result>(ask: (bounds: Bounds, camera: string) => Promise<Result>) {
  const fetcher = remember((key: string) => {
    const [camera, start, end] = key.split("/");
    return () => ask({ start: Number(start), end: Number(end) }, camera);
  });
  return ({ start, end }: Bounds, camera = "") => fetcher(`${camera}/${start}/${end}`);
}

const spanQuery = ({ start, end }: Bounds) => `after=${start / 1000}&before=${end / 1000}`;

/** All events of a day, newest first. */
export const eventsOf = perDay(({ start, end }) => listEventsBetween(start, end));

/** What was recorded on a day. */
export const recordingsOf = perDay(async (bounds, camera) => {
  const path = `cameras/${camera}/recordings?${spanQuery(bounds)}`;
  return (await api.get<FrigateRecordings>(path)).ranges;
});

export const previewsOf = perDay((bounds, camera) =>
  api.get<FrigatePreviews>(`cameras/${camera}/previews?${spanQuery(bounds)}`),
);

/** The days with video, on this device's calendar. */
export const recordedDaysOf = remember((camera: string) => async () => {
  const timezone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const path = `cameras/${camera}/days?timezone=${timezone}`;
  return (await api.get<FrigateRecordedDays>(path)).days;
});

export async function postOffer(path: string, sdp: string): Promise<string> {
  const { sdp: answer } = await api.post<{ sdp?: string }>(path, { sdp });
  if (!answer) throw new Error("The camera did not answer");
  return answer;
}

export interface MediaSource {
  uri: string;
  headers: Record<string, string>;
}

export function mediaSource(path: string): MediaSource & ImageURISource {
  return { uri: api.url(path), headers: api.headers() };
}
