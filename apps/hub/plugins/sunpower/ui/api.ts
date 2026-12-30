import { pluginApi } from "../../../client/sdk";
import type { SolarHistoryResponse, SolarStatus } from "../types.js";

export const STATUS_REFRESH_MS = 60_000;
export const HISTORY_REFRESH_MS = 5 * 60_000;

const api = pluginApi("sunpower");

export type Range = 14 | 30 | 90;

export const getStatus = () => api.get<SolarStatus>("status");
export const getHistory: Record<Range, () => Promise<SolarHistoryResponse>> = {
  14: () => api.get("history?days=14"),
  30: () => api.get("history?days=30"),
  90: () => api.get("history?days=90"),
};
