import type {
  DiffuserDeviceMode,
  DiffuserGrade,
  DiffuserSchedule,
  DiffuserSettingsPatch,
} from "./messages.js";

// Reverse-engineered from Aroma360 A360 Diffuser (com.aroma360.kube) GranwinAgent / ScentBLE:
// unencrypted BLE service carrying TLV data points, split into 20-byte frames of
// [message id, 1-based index, up to 18 bytes].
export const LOCAL_SERVICE_UUID = "0000ee01-0000-1000-8000-00805f9b34fb";
export const LOCAL_NOTIFY_UUID = "0000ee02-0000-1000-8000-00805f9b34fb";
export const LOCAL_WRITE_UUID = "0000ee03-0000-1000-8000-00805f9b34fb";

const FRAME_DATA_BYTES = 18;
const HEADER_BYTES = 2;
const DP_POWER = 1;
const DP_FAN = 2;
const DP_CHILD_LOCK = 3;
const DP_VERSIONS = 5;
const DP_NAME = 6;
const DP_OIL = 8;
const DP_CLOCK = 10;
const DP_GRADES = 14;
const DP_SCHEDULE = 23;
const TYPE_BOOL = 0x01;
const TYPE_LOCK_BOOL = 0x11;
const TYPE_BYTES = 0xaf;
const BOOLEAN_TYPES = new Set([TYPE_BOOL, TYPE_LOCK_BOOL]);
const VARIABLE_LENGTH_TYPES = new Set([TYPE_BYTES, 0xbf]);
const MODE_SCHEDULE = 0;
const MODE_CONTINUOUS_OR_COUNTDOWN = 1;
const MODE_QUICK = 2;
const CONTINUOUS_SENTINEL_HOUR = 100;
const DEFAULT_COUNTDOWN_FLAGS = 0x80;
const DEFAULT_QUICK_SECONDS = 300;
const MAX_SCHEDULES = 5;
const MIN_GRADE = 1;
const MAX_GRADE = 20;

export interface VangoghState {
  name: string;
  power: boolean | null;
  fan: boolean | null;
  childLock: boolean | null;
  oilPercent: number | null;
  deviceMode: DiffuserDeviceMode | null;
  grade: number | null;
  grades: DiffuserGrade[];
  schedules: DiffuserSchedule[];
  countdownFlags?: number;
  pcbaVersion?: string;
  firmwareVersion?: string;
}

export function framePayload(
  payload: Buffer,
  msgId = Math.floor(Math.random() * 254) + 1,
): Buffer[] {
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < payload.length; offset += FRAME_DATA_BYTES) {
    const slice = payload.subarray(offset, offset + FRAME_DATA_BYTES);
    chunks.push(Buffer.concat([Buffer.from([msgId & 0xff, chunks.length + 1]), slice]));
  }
  if (payload.length === 0 || payload.length % FRAME_DATA_BYTES === 0) {
    chunks.push(Buffer.from([msgId & 0xff, chunks.length + 1]));
  }
  return chunks;
}

export function buildStatusQueryPayload(): Buffer {
  return Buffer.from([0x00]);
}

export function buildPowerPayload(on: boolean): Buffer {
  return Buffer.from([0xff, 0x01, 0x00, DP_POWER, TYPE_BOOL, on ? 0x01 : 0x00]);
}

function clampGrade(grade: number): number {
  return Math.max(MIN_GRADE, Math.min(MAX_GRADE, Math.round(grade)));
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function parseTime(value: string): [number, number] {
  const match = /^(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return [0, 0];
  const hour = Math.max(0, Math.min(23, Number(match[1])));
  const minute = Math.max(0, Math.min(59, Number(match[2])));
  return [hour, minute];
}

function encodeVariableDp(dp: number, body: Buffer): Buffer {
  const header = Buffer.alloc(5);
  header.writeUInt16BE(dp, 0);
  header[2] = TYPE_BYTES;
  header.writeUInt16BE(body.length, 3);
  return Buffer.concat([header, body]);
}

function encodeClockDp(date: Date): Buffer {
  const body = Buffer.from([
    Math.max(0, Math.min(99, date.getFullYear() - 2000)),
    date.getMonth() + 1,
    date.getDate(),
    date.getDay(),
    date.getHours(),
    date.getMinutes(),
    date.getSeconds(),
  ]);
  return encodeVariableDp(DP_CLOCK, body);
}

function encodeScheduleDp(
  mode: "24h" | "schedule",
  grade: number,
  schedules: readonly DiffuserSchedule[],
  countdownFlags: number,
): Buffer {
  const limited = schedules.slice(0, MAX_SCHEDULES);
  const parts: Buffer[] = [
    Buffer.from([0x01, 0x01, mode === "schedule" ? MODE_SCHEDULE : MODE_CONTINUOUS_OR_COUNTDOWN]),
    Buffer.from([limited.length]),
  ];

  for (const schedule of limited) {
    let flags = schedule.enabled ? 0x80 : 0;
    for (const day of schedule.days) {
      if (Number.isInteger(day) && day >= 0 && day <= 6) {
        flags |= 1 << day;
      }
    }
    const [startHour, startMinute] = parseTime(schedule.start);
    const [endHour, endMinute] = parseTime(schedule.end);
    parts.push(
      Buffer.from([flags, startHour, startMinute, endHour, endMinute, clampGrade(schedule.grade)]),
    );
  }

  const quick = Buffer.alloc(2);
  quick.writeUInt16BE(DEFAULT_QUICK_SECONDS, 0);
  parts.push(
    Buffer.from([CONTINUOUS_SENTINEL_HOUR, 0, countdownFlags & 0xff, clampGrade(grade)]),
    quick,
  );
  return encodeVariableDp(DP_SCHEDULE, Buffer.concat(parts));
}

export function buildSettingsPayload(
  patch: DiffuserSettingsPatch,
  current?: Pick<VangoghState, "deviceMode" | "grade" | "schedules" | "countdownFlags">,
  now: Date = new Date(),
): Buffer {
  const dps: Buffer[] = [];

  if (patch.fan !== undefined) {
    dps.push(encodeVariableDp(DP_FAN, Buffer.from([0x01, 0x01, patch.fan ? 0x01 : 0x00])));
  }
  if (patch.childLock !== undefined) {
    dps.push(Buffer.from([0x00, DP_CHILD_LOCK, TYPE_LOCK_BOOL, patch.childLock ? 0x01 : 0x00]));
  }
  if (
    patch.deviceMode !== undefined ||
    patch.grade !== undefined ||
    patch.schedules !== undefined
  ) {
    const mode = patch.deviceMode ?? (current?.deviceMode === "schedule" ? "schedule" : "24h");
    const grade = clampGrade(patch.grade ?? current?.grade ?? MAX_GRADE);
    const schedules = patch.schedules ?? current?.schedules ?? [];
    const flags = current?.countdownFlags ?? DEFAULT_COUNTDOWN_FLAGS;
    dps.push(encodeScheduleDp(mode, grade, schedules, flags));
  }
  if (patch.syncClock || patch.schedules !== undefined || patch.deviceMode === "schedule") {
    dps.push(encodeClockDp(now));
  }
  if (dps.length === 0) {
    throw new Error("No diffuser settings were specified");
  }

  return Buffer.concat([Buffer.from([0xff, dps.length]), ...dps]);
}

function readOilPercent(data: Buffer): number | null {
  if (data.length === 2) return data[1];
  if (data.length < 13) return null;
  const capacity = data.readUInt16BE(1);
  const remaining = data.readUInt16BE(5);
  return capacity > 0 ? Math.round((remaining * 100) / capacity) : null;
}

function readGrades(data: Buffer): DiffuserGrade[] {
  if (data.length < 1) return [];
  const count = data[0];
  const grades: DiffuserGrade[] = [];
  for (let i = 0; i < count; i += 1) {
    const offset = 1 + i * 4;
    if (offset + 4 > data.length) break;
    grades.push({
      grade: i + 1,
      workSeconds: data.readUInt16BE(offset),
      pauseSeconds: data.readUInt16BE(offset + 2),
    });
  }
  return grades;
}

function applySchedulePoint(state: VangoghState, data: Buffer): void {
  if (data.length < 10) return;
  const modeByte = data[2];
  const taskCount = data[3];
  const tasksEnd = 4 + taskCount * 6;
  if (data.length < tasksEnd + 6) return;

  const schedules: DiffuserSchedule[] = [];
  for (let i = 0; i < taskCount; i += 1) {
    const offset = 4 + i * 6;
    const flags = data[offset];
    const days: number[] = [];
    for (let day = 0; day <= 6; day += 1) {
      if ((flags & (1 << day)) !== 0) days.push(day);
    }
    schedules.push({
      enabled: (flags & 0x80) !== 0,
      days,
      start: `${pad2(data[offset + 1])}:${pad2(data[offset + 2])}`,
      end: `${pad2(data[offset + 3])}:${pad2(data[offset + 4])}`,
      grade: data[offset + 5],
    });
  }

  const remainingHour = data[tasksEnd];
  const countdownFlags = data[tasksEnd + 2];
  const manualGrade = data[tasksEnd + 3];

  state.schedules = schedules;
  state.countdownFlags = countdownFlags;
  state.grade = manualGrade > 0 ? manualGrade : null;

  if (modeByte === MODE_SCHEDULE) {
    state.deviceMode = "schedule";
  } else if (modeByte === MODE_CONTINUOUS_OR_COUNTDOWN) {
    const remainingMinute = data[tasksEnd + 1];
    const activeCountdown =
      state.power === true &&
      remainingHour !== CONTINUOUS_SENTINEL_HOUR &&
      (remainingHour > 0 || remainingMinute > 0);
    state.deviceMode = activeCountdown ? "countdown" : "24h";
  } else if (modeByte === MODE_QUICK) {
    state.deviceMode = "quick";
  } else {
    state.deviceMode = null;
  }
}

function applyVariableDataPoint(state: VangoghState, dp: number, data: Buffer): void {
  if (dp === DP_FAN && data.length >= 3) {
    state.fan = data[2] > 0;
  } else if (dp === DP_VERSIONS && data.length >= 8) {
    const [pcba, firmware] = data.toString("ascii").replace(/\0/g, "").trim().split(/\s+/);
    if (pcba) state.pcbaVersion = pcba;
    if (firmware) state.firmwareVersion = firmware;
  } else if (dp === DP_NAME) {
    const name = data.subarray(0, 16).toString("utf8").replace(/\0+$/, "").trim();
    if (name) state.name = name;
  } else if (dp === DP_OIL) {
    state.oilPercent = readOilPercent(data);
  } else if (dp === DP_GRADES) {
    state.grades = readGrades(data);
  } else if (dp === DP_SCHEDULE) {
    applySchedulePoint(state, data);
  }
}

export function parseTlvPayload(buf: Buffer): VangoghState {
  const state: VangoghState = {
    name: "Vangogh 2.0",
    power: null,
    fan: null,
    childLock: null,
    oilPercent: null,
    deviceMode: null,
    grade: null,
    grades: [],
    schedules: [],
  };
  let offset = HEADER_BYTES;

  while (offset + 3 <= buf.length) {
    const dp = buf.readUInt16BE(offset);
    const type = buf[offset + 2];
    offset += 3;

    if (BOOLEAN_TYPES.has(type)) {
      if (offset + 1 > buf.length) break;
      if (dp === DP_POWER) state.power = buf[offset] === 1;
      else if (dp === DP_CHILD_LOCK) state.childLock = buf[offset] === 1;
      offset += 1;
    } else if (VARIABLE_LENGTH_TYPES.has(type)) {
      if (offset + 2 > buf.length) break;
      const length = buf.readUInt16BE(offset);
      offset += 2;
      if (offset + length > buf.length) break;
      applyVariableDataPoint(state, dp, buf.subarray(offset, offset + length));
      offset += length;
    } else {
      break;
    }
  }

  return state;
}
