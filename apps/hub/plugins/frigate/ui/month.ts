import type { RecordedDay } from "../types.js";
import { dayFrom, dayKey } from "./history.ts";

export interface Month {
  year: number;
  /** From 0 to 11. */
  month: number;
}

export const monthOf = (key: string): Month => {
  const [year, month] = key.split("-").map(Number);
  return { year, month: month - 1 };
};

export function addMonths({ year, month }: Month, count: number): Month {
  const date = new Date(year, month + count, 1);
  return { year: date.getFullYear(), month: date.getMonth() };
}

export const compareMonths = (a: Month, b: Month): number =>
  (a.year - b.year) * 12 + a.month - b.month;

export function monthLabel({ year, month }: Month): string {
  return new Date(year, month, 1).toLocaleDateString([], { month: "long", year: "numeric" });
}

/** The days of a month in weeks that start on Sunday, with null around them. */
export function weeksOf({ year, month }: Month): (string | null)[][] {
  const count = new Date(year, month + 1, 0).getDate();
  const cells: (string | null)[] = Array(new Date(year, month, 1).getDay()).fill(null);
  for (let date = 1; date <= count; date += 1) {
    cells.push(dayKey(new Date(year, month, date).getTime()));
  }
  while (cells.length % 7 > 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

export interface HourSpan {
  /** From 0 to 24. */
  from: number;
  to: number;
  /** Whether something was seen. */
  active: boolean;
}

/** Neighboring hours that look the same, to draw a day as a bar with few pieces. */
export function hourSpans({ hours }: Pick<RecordedDay, "hours">): HourSpan[] {
  const spans: HourSpan[] = [];
  for (const { hour, events } of hours) {
    const last = spans.at(-1);
    const active = events > 0;
    if (last && last.to === hour && last.active === active) last.to = hour + 1;
    else spans.push({ from: hour, to: hour + 1, active });
  }
  return spans;
}

const MOSTLY_RECORDED = 0.9;

/** What there is to watch on a day, in words. */
export function describeRecorded(key: string, recorded: RecordedDay | undefined): string {
  if (!recorded) return "No video saved";
  const seconds = recorded.hours.reduce((total, hour) => total + hour.seconds, 0);
  const { start, end } = dayFrom(key, Date.now());
  const available = (Math.min(end, Date.now()) - start) / 1000;
  if (seconds >= available * MOSTLY_RECORDED) {
    return end > Date.now() ? "Video of the whole day so far" : "Video of the whole day";
  }
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"} of video`;
  const hours = Math.round(minutes / 60);
  return `About ${hours} ${hours === 1 ? "hour" : "hours"} of video`;
}
