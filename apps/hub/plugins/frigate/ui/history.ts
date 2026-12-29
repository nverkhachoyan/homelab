import type { FeedEvent } from "./events";

export type EventKind = "all" | "person" | "doorbell" | "car" | "animal";
export type KnownKind = Exclude<EventKind, "all">;

const KINDS: Record<string, KnownKind> = {
  person: "person",
  doorbell: "doorbell",
  car: "car",
  motorcycle: "car",
  bus: "car",
  dog: "animal",
  cat: "animal",
  bird: "animal",
};

export function kindOf(label: string): KnownKind | null {
  return Object.hasOwn(KINDS, label) ? KINDS[label] : null;
}

export interface Day {
  /** Such as 2026-12-24, on this device's calendar. */
  key: string;
  /** Days before today. */
  ago: number;
  /** In milliseconds since 1970. */
  start: number;
  end: number;
}

const DAY_MS = 24 * 60 * 60_000;
const pad = (value: number) => String(value).padStart(2, "0");

export function dayKey(timeMs: number): string {
  const date = new Date(timeMs);
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
}

/** Goes through Date, as days last 23 or 25 hours when the clocks change. */
export function dayFrom(key: string, nowMs: number): Day {
  const [year, month, date] = key.split("-").map(Number);
  const start = new Date(year, month - 1, date).getTime();
  const end = new Date(year, month - 1, date + 1).getTime();
  const now = new Date(nowMs);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return { key, ago: Math.round((today - start) / DAY_MS), start, end };
}

export const dayAt = (timeMs: number, nowMs: number): Day => dayFrom(dayKey(timeMs), nowMs);

export function dayBefore(nowMs: number, ago: number): Day {
  const now = new Date(nowMs);
  return dayAt(new Date(now.getFullYear(), now.getMonth(), now.getDate() - ago).getTime(), nowMs);
}

const formatDate = ({ start }: Day, options: Intl.DateTimeFormatOptions) =>
  new Date(start).toLocaleDateString([], options);

export function dayLabel(day: Day): string {
  if (day.ago === 0) return "Today";
  if (day.ago === 1) return "Yesterday";
  return formatDate(day, { weekday: "short", month: "short", day: "numeric" });
}

export const dateLabel = (day: Day): string =>
  formatDate(day, { weekday: "long", month: "long", day: "numeric" });

/** For headings and for screen readers, which have the room. */
export function longDayLabel(day: Day): string {
  const date = dateLabel(day);
  if (day.ago === 0) return `Today, ${date}`;
  if (day.ago === 1) return `Yesterday, ${date}`;
  return date;
}

export function clockLabel(timeMs: number, withSeconds = false): string {
  return new Date(timeMs).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
    ...(withSeconds && { second: "2-digit" }),
  });
}

export interface HistoryFilter {
  kind: EventKind;
  /** The name of someone Frigate recognized. */
  person: string | null;
}

export const NO_FILTER: HistoryFilter = { kind: "all", person: null };

export function filterEvents(events: FeedEvent[], { kind, person }: HistoryFilter): FeedEvent[] {
  return events.filter(
    (event) =>
      (kind === "all" || kindOf(event.label) === kind) &&
      (person === null || (event.label === "person" && event.subLabel === person)),
  );
}

export function eventsOfDay(events: FeedEvent[], { start, end }: Day): FeedEvent[] {
  return events.filter(({ startTime }) => {
    const time = Date.parse(startTime);
    return time >= start && time < end;
  });
}

/** The people Frigate recognized, those seen most first. */
export function knownPeople(events: FeedEvent[]): string[] {
  const counts = new Map<string, number>();
  for (const { label, subLabel } of events) {
    if (label === "person" && subLabel) counts.set(subLabel, (counts.get(subLabel) ?? 0) + 1);
  }
  return [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).map(([name]) => name);
}

/** Which kinds are worth offering as a filter. */
export function presentKinds(events: FeedEvent[]): KnownKind[] {
  const present = new Set(events.map(({ label }) => kindOf(label)));
  return (["person", "doorbell", "car", "animal"] as const).filter((kind) => present.has(kind));
}

export interface Neighbors {
  newer: FeedEvent | null;
  older: FeedEvent | null;
}

/** The events around one in a list that has the newest first. */
export function neighborsOf(events: FeedEvent[], id: string): Neighbors {
  const index = events.findIndex((event) => event.id === id);
  if (index < 0) return { newer: null, older: null };
  return { newer: events[index - 1] ?? null, older: events[index + 1] ?? null };
}

/** A name for a saved file that sorts by time. */
export function fileName(camera: string, timeMs: number, extension: "mp4" | "jpg"): string {
  const date = new Date(timeMs);
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join("-");
  return `${camera}_${dayKey(timeMs)}_${time}.${extension}`;
}
