import type { DiffuserGrade, DiffuserOverview, DiffuserStatus } from "../types.js";
import type { ScentUiMode } from "./useDiffuser";

export function describeMode(mode: ScentUiMode, isSpraying: boolean): string {
  if (isSpraying) return "Spraying";
  return mode === "on" ? "On" : mode === "auto" ? "Auto" : "Off";
}

export function describeOil({ oilPercent, isLowOnOil }: DiffuserStatus): {
  detail?: string;
  detailColor?: "warn";
} {
  if (oilPercent === null) return {};
  return isLowOnOil
    ? { detail: `Oil is low (${oilPercent}%)`, detailColor: "warn" }
    : { detail: `Oil ${oilPercent}%` };
}

/** Such as "1 h 30 min". */
export function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const parts = [
    hours && `${hours} h`,
    minutes && `${minutes} min`,
    seconds % 60 && `${seconds % 60} sec`,
  ];
  return parts.filter(Boolean).join(" ");
}

/** Formats "HH:MM" into a readable 12-hour label such as "7:00 AM". */
export function formatClock(value: string): string {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return value;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const suffix = hour >= 12 ? "PM" : "AM";
  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  return minute === 0
    ? `${displayHour} ${suffix}`
    : `${displayHour}:${String(minute).padStart(2, "0")} ${suffix}`;
}

export function formatGradeOption(grade: number, grades: readonly DiffuserGrade[]): string {
  const match = grades.find((item) => item.grade === grade);
  const percent = grade * 5;
  if (!match) return `Grade ${grade} (${percent}%)`;
  return `Grade ${grade} (${percent}% — ${formatDuration(match.workSeconds)} on, ${formatDuration(match.pauseSeconds)} off)`;
}

export function describeAutomation(automation: DiffuserOverview["automation"]): string {
  if (!automation.enabled) return "Off";
  const parts = [formatDuration(automation.burstSeconds)];
  if (automation.activeHoursEnabled) {
    parts.push(
      `${formatClock(automation.activeHoursStart)}–${formatClock(automation.activeHoursEnd)}`,
    );
  }
  return parts.join(", ");
}

export function describeDeviceSettings(diffuser: DiffuserStatus): string {
  const parts: string[] = [];
  if (diffuser.deviceMode === "24h") {
    parts.push(diffuser.grade ? `Grade ${diffuser.grade}` : "24-hour");
    parts.push("24-hour");
  } else if (diffuser.deviceMode === "schedule") {
    const active = diffuser.schedules.filter((slot) => slot.enabled).length;
    parts.push(active === 1 ? "1 schedule" : `${active} schedules`);
  } else if (diffuser.deviceMode === "countdown") {
    parts.push("Timer");
  } else if (diffuser.deviceMode === "quick") {
    parts.push("Quick spray");
  }
  if (diffuser.fan === false) parts.push("Fan off");
  else if (diffuser.fan === true) parts.push("Fan on");
  return parts.join(" · ");
}

export function parseClockInput(text: string): string | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}
