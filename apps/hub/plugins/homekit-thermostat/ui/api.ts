import { pluginApi } from "../../../client/sdk";
import type {
  ThermostatControlRequest,
  ThermostatHistoryResponse,
  ThermostatStatus,
} from "../types.js";

export const PLUGIN_ID = "homekit-thermostat";
export const REFRESH_MS = 60_000;
const api = pluginApi(PLUGIN_ID);

export const getStatus = () => api.get<ThermostatStatus>("status");
export const getHistory = () => api.get<ThermostatHistoryResponse>("history");
export const control = (request: ThermostatControlRequest) =>
  api.post<ThermostatStatus>("control", request);
