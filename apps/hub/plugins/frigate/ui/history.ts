import type { FeedEvent } from "./events";

export const HISTORY_DAYS = 14;

export type EventKind = "all" | "person" | "doorbell" | "car" | "animal";
export type KnownKind = Exclude<EventKind, "all">;

const KINDS: Record<string, KnownKind> = {
  person: "person",
  doorbell: "doorbell",
  car: "car",
  dog: "animal",
  cat: "animal",
};

export function kindOf(label: string): KnownKind | null {
  return Object.hasOwn(KINDS, label) ? KINDS[label] : null;
}

export interface Day {
  /** Days before today. */
  ago: number;
  /** In milliseconds since 1970. */
  start: number;
  end: number;
}

export function dayBefore(nowMs: number, ago: number): Day {
  const date = new Date(nowMs);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - ago);
  const start = date.getTime();
  date.setDate(date.getDate() + 1);
  return { ago, start, end: date.getTime() };
}

export function dayLabel({ ago, start }: Day): string {
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  const date = new Date(start);
  if (ago < 7) return date.toLocaleDateString([], { weekday: "long" });
  return date.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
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
  const pad = (value: number) => String(value).padStart(2, "0");
  const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join("-");
  return `${camera}_${day}_${time}.${extension}`;
}
