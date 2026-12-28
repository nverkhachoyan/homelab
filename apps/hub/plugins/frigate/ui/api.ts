import type { ImageURISource } from "react-native";
import { pluginApi } from "../../../client/sdk";
import type { FrigateActivity, FrigateCameras, FrigateRecordedEvents } from "../types.js";
import type { EventFilter } from "./events";

const api = pluginApi("frigate");

export const TOPIC = { topic: "frigate" };
export const REFRESH_MS = 60_000;
export const CAMERAS_REFRESH_MS = 5 * 60_000;

export const getActivity = () => api.get<FrigateActivity>("activity");
export const getCameras = () => api.get<FrigateCameras>("cameras");

const recordedEvents = (query: string) => () =>
  api.get<FrigateRecordedEvents>(`events?limit=25${query}`);

/** Polling needs the same function on every render. */
export const RECORDED_EVENTS: Record<EventFilter, () => Promise<FrigateRecordedEvents>> = {
  all: recordedEvents(""),
  doorbell: recordedEvents("&label=doorbell"),
  person: recordedEvents("&label=person"),
  car: recordedEvents("&label=car"),
};

export interface MediaSource {
  uri: string;
  headers: Record<string, string>;
}

export function mediaSource(path: string): MediaSource & ImageURISource {
  return { uri: api.url(path), headers: api.headers() };
}
