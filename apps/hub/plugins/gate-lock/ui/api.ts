import { pluginApi } from "../../../client/sdk";
import type { LockStatus } from "../types.js";

export const PLUGIN_ID = "gate-lock";
const api = pluginApi(PLUGIN_ID);

export const getStatus = () => api.get<LockStatus>("status");
export const refresh = () => api.post<LockStatus>("refresh");
export const lock = () => api.post<LockStatus>("lock");
export const unlock = (passcode: string) => api.post<LockStatus>("unlock", { passcode });
