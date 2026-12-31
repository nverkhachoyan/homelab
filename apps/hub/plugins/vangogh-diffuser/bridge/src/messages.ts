export type DiffuserAction = "on" | "off" | "burst" | "refresh" | "configure";

export type DiffuserDeviceMode = "24h" | "schedule" | "countdown" | "quick";

export interface DiffuserGrade {
  grade: number;
  workSeconds: number;
  pauseSeconds: number;
}

export interface DiffuserSchedule {
  enabled: boolean;
  /** 0 = Sunday .. 6 = Saturday */
  days: number[];
  /** HH:MM in 24-hour time */
  start: string;
  /** HH:MM in 24-hour time */
  end: string;
  grade: number;
}

export interface DiffuserSettingsPatch {
  fan?: boolean;
  childLock?: boolean;
  deviceMode?: "24h" | "schedule";
  grade?: number;
  schedules?: DiffuserSchedule[];
  syncClock?: boolean;
}

export interface DiffuserCommandRequest {
  id?: string;
  action: DiffuserAction;
  durationSeconds?: number;
  settings?: DiffuserSettingsPatch;
}

export interface DiffuserCommandResult {
  id: string;
  action: DiffuserAction;
  ok: boolean;
  error?: string;
}

export interface DiffuserState {
  online: boolean;
  name: string;
  power: boolean | null;
  fan: boolean | null;
  childLock: boolean | null;
  oilPercent: number | null;
  deviceMode: DiffuserDeviceMode | null;
  grade: number | null;
  grades: DiffuserGrade[];
  schedules: DiffuserSchedule[];
  pcbaVersion?: string;
  firmwareVersion?: string;
  burstActive: boolean;
  burstEndsAt?: string | null;
  bridgeHost?: string;
  updatedAt?: string;
  error?: string;
  lastCommand?: DiffuserCommandResult;
}
