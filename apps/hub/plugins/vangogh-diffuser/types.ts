import type { DiffuserState } from "./bridge/src/messages.js";

export type {
  DiffuserAction,
  DiffuserCommandRequest,
  DiffuserCommandResult,
  DiffuserDeviceMode,
  DiffuserGrade,
  DiffuserSchedule,
  DiffuserSettingsPatch,
  DiffuserState,
} from "./bridge/src/messages.js";

export interface ScentAutomationConfig {
  enabled: boolean;
  burstSeconds: number;
  cooldownMinutes: number;
  stopWhenHvacStops: boolean;
  activeHoursEnabled: boolean;
  activeHoursStart: string;
  activeHoursEnd: string;
  lastTriggeredAt: string | null;
  lastTriggerReason: string | null;
}

export interface DiffuserStatus extends DiffuserState {
  bridgeOnline: boolean;
  isLowOnOil: boolean;
}

export interface DiffuserOverview {
  diffuser: DiffuserStatus;
  automation: ScentAutomationConfig;
  warnings: string[];
}
