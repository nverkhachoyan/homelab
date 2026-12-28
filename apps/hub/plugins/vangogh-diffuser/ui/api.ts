import { pluginApi } from "../../../client/sdk";
import type { DiffuserCommandRequest, DiffuserOverview, ScentAutomationConfig } from "../types.js";

export const PLUGIN_ID = "vangogh-diffuser";
const api = pluginApi(PLUGIN_ID);

export const getOverview = () => api.get<DiffuserOverview>("status");
export const sendCommand = (command: DiffuserCommandRequest) =>
  api.post<{ id: string }>("command", command);
export const updateAutomation = (patch: Partial<ScentAutomationConfig>) =>
  api.patch<ScentAutomationConfig>("automation", patch);
