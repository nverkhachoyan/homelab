import type { ImageURISource } from "react-native";
import { pluginApi } from "../../../client/sdk";
import type {
  FrigateActivity,
  FrigateCameras,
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
const DAY_MS = 24 * 60 * 60_000;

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

const dayFetcher = remember((key: string) => () => {
  const [start, end] = key.split("-").map(Number);
  return listEventsBetween(start, end);
});

/** All events of a day, newest first. */
export const eventsOf = ({ start, end }: Pick<Day, "start" | "end">) =>
  dayFetcher(`${start}-${end}`);

/** What was recorded in the last day. */
export const recordingsOf = remember((camera: string) => async () => {
  const now = Date.now();
  const query = `after=${(now - DAY_MS) / 1000}&before=${now / 1000}`;
  return (await api.get<FrigateRecordings>(`cameras/${camera}/recordings?${query}`)).ranges;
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
