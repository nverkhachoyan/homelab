import type { RecordedRange } from "../types.js";
import { type Day, dayAt, dayBefore, dayFrom, dayKey } from "./history.ts";
import { cutRange, NOT_SAVED_YET_S, nearestRecorded } from "./timeline.ts";

/** What someone asked to see. Times are in seconds since 1970. */
export type Wish =
  /** This moment, or else the nearest one of the same day. */
  | { kind: "at"; time: number }
  /** The first moment from here on, however many days later that is. */
  | { kind: "after"; time: number }
  /** The last moment up to here, however many days earlier that is. */
  | { kind: "before"; time: number }
  /** A good place to start watching a day. */
  | { kind: "day"; key: string };

export interface Footage {
  /** What was recorded on a day, or null while that is unknown. */
  rangesOn(key: string): RecordedRange[] | null;
  /** When something was seen on a day, oldest first, or null while that is unknown. */
  eventsOn(key: string): number[] | null;
  /** The days with video, oldest first, or null while they are unknown. */
  days: string[] | null;
}

export type Found =
  | { kind: "play"; time: number }
  | { kind: "live" }
  /** It takes the recordings of this day to know. */
  | { kind: "load"; key: string }
  | { kind: "nothing" };

/** A moment to see someone arrive. */
export const LEAD_IN_S = 5;
/** How much is left to watch after going back over a gap. */
const TAIL_S = 10;
/** Shortly after midnight, the nearest moment can be on the day before. */
const NEAR_S = 5 * 60;

export function timeOfWish(wish: Wish, nowMs: number): number {
  if (wish.kind !== "day") return wish.time;
  const { start, end } = dayFrom(wish.key, nowMs);
  return Math.min((start + end) / 2, nowMs) / 1000;
}

function within({ start, end }: Day, ranges: RecordedRange[]): RecordedRange[] {
  return ranges.flatMap((range) => cutRange(range, { start: start / 1000, end: end / 1000 }) ?? []);
}

function findOnDay(key: string, footage: Footage, nowMs: number): Found {
  const ranges = footage.rangesOn(key);
  const events = footage.eventsOn(key);
  if (!ranges || !events) return { kind: "load", key };
  const recorded = within(dayFrom(key, nowMs), ranges);
  const [first] = recorded;
  if (!first) return { kind: "nothing" };
  const seen = events.find((time) =>
    recorded.some(({ start, end }) => time >= start - LEAD_IN_S && time < end),
  );
  return { kind: "play", time: Math.max(first.start, (seen ?? first.start) - LEAD_IN_S) };
}

/** The days to look through, starting with the one that `time` is on. */
function daysFrom(time: number, footage: Footage, nowMs: number, forward: boolean): string[] {
  const here = dayKey(time * 1000);
  const today = dayKey(nowMs);
  if (!footage.days) {
    // Without a list, the days around it are worth a try.
    const next = dayBefore(nowMs, dayAt(time * 1000, nowMs).ago + (forward ? -1 : 1)).key;
    return [here, next].filter((key) => key <= today);
  }
  const days = forward
    ? footage.days.filter((key) => key > here && key <= today)
    : footage.days.filter((key) => key < here).reverse();
  return [here, ...days];
}

/** Finds the moment to play for a wish. */
export function resolveWish(wish: Wish, footage: Footage, nowMs: number): Found {
  if (wish.kind === "day") return findOnDay(wish.key, footage, nowMs);
  const { time } = wish;
  if (time >= nowMs / 1000 - NOT_SAVED_YET_S) return { kind: "live" };

  if (wish.kind === "at") {
    const day = dayAt(time * 1000, nowMs);
    const ranges = footage.rangesOn(day.key);
    if (!ranges) return { kind: "load", key: day.key };
    const sameDay = within(day, ranges);
    const near = nearestRecorded(time, sameDay.length > 0 ? sameDay : ranges);
    if (near === null || (sameDay.length === 0 && Math.abs(near - time) > NEAR_S)) {
      return { kind: "nothing" };
    }
    // The very end of a clip would be over before anyone saw it.
    const back = near < time - 1 ? ranges.find(({ end }) => end > near) : undefined;
    return { kind: "play", time: back ? Math.max(back.start, back.end - TAIL_S) : near };
  }

  const forward = wish.kind === "after";
  for (const key of daysFrom(time, footage, nowMs, forward)) {
    const ranges = footage.rangesOn(key);
    if (!ranges) return { kind: "load", key };
    const range = forward
      ? ranges.find(({ end }) => end > time + 1)
      : ranges.findLast(({ start }) => start < time);
    if (!range) continue;
    if (forward) return { kind: "play", time: Math.max(range.start, time) };
    return {
      kind: "play",
      time: time < range.end ? time : Math.max(range.start, range.end - TAIL_S),
    };
  }
  return { kind: forward ? "live" : "nothing" };
}
