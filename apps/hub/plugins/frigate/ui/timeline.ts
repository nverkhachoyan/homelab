import type { RecordedRange } from "../types.js";
import type { FeedEvent } from "./events";
import { kindOf } from "./history.ts";

const HOUR_S = 60 * 60;
/** How much video to load at once. Longer playlists take Frigate a while. */
const MAX_PLAYBACK_S = HOUR_S;
/** Days with only a few clips fit into one playlist, which has no pauses between them. */
const MAX_PLAYBACK_SPAN_S = 12 * HOUR_S;
/** Frigate saves about ten seconds at a time, so the newest moments cannot be played yet. */
export const NOT_SAVED_YET_S = 20;
/** Frigate's segments have tiny gaps between them. */
const MAX_JOINED_GAP_S = 3;

export interface Span {
  start: number;
  end: number;
}

/** A stretch of recordings to play, in which gaps are skipped. */
export interface Playback extends Span {
  ranges: RecordedRange[];
}

const clamp = (value: number, { start, end }: Span) => Math.min(Math.max(value, start), end);

/** How long a range plays. */
const lengthOf = ({ start, end, length }: RecordedRange) => length ?? end - start;

/** The part of a range that is within a span, or null if there is none. */
export function cutRange(range: RecordedRange, span: Span): RecordedRange | null {
  const start = Math.max(range.start, span.start);
  const end = Math.min(range.end, span.end);
  if (end <= start) return null;
  const share = (end - start) / (range.end - range.start);
  return { start, end, length: lengthOf(range) * share };
}

/** Joins the recordings of neighboring days, which both have the segment around midnight. */
export function joinRanges(days: RecordedRange[][]): RecordedRange[] {
  const joined: Required<RecordedRange>[] = [];
  for (const range of days.flat().sort((a, b) => a.start - b.start)) {
    const last = joined.at(-1);
    if (!last || range.start - last.end > MAX_JOINED_GAP_S) {
      joined.push({ ...range, length: lengthOf(range) });
      continue;
    }
    const added = cutRange(range, { start: last.end, end: range.end });
    if (!added) continue;
    last.end = added.end;
    last.length += lengthOf(added);
  }
  return joined;
}

/** Lists of recordings are a little old, and a camera that recorded just now still does. */
const STILL_RECORDING_S = 3 * 60;

export function assumeOngoing(ranges: RecordedRange[], nowS: number): RecordedRange[] {
  const last = ranges.at(-1);
  const newest = Math.floor(nowS) - NOT_SAVED_YET_S;
  if (!last || last.end >= newest || last.end < nowS - STILL_RECORDING_S) return ranges;
  const length = lengthOf(last) + newest - last.end;
  return [...ranges.slice(0, -1), { start: last.start, end: newest, length }];
}

export const isRecorded = (time: number, ranges: RecordedRange[]): boolean =>
  ranges.some(({ start, end }) => time >= start && time < end);

/** The nearest moment that was recorded, or null if there is none. */
export function nearestRecorded(time: number, ranges: RecordedRange[]): number | null {
  let nearest: number | null = null;
  for (const range of ranges) {
    // Exactly at the end there is no picture left to show.
    const candidate = clamp(time, {
      start: range.start,
      end: Math.max(range.start, range.end - 1),
    });
    if (nearest === null || Math.abs(candidate - time) < Math.abs(nearest - time)) {
      nearest = candidate;
    }
  }
  return nearest;
}

export function playbackFrom(time: number, ranges: RecordedRange[]): Playback | null {
  const nearest = nearestRecorded(time, ranges);
  if (nearest === null) return null;
  const start = Math.floor(nearest);
  const within: RecordedRange[] = [];
  let left = MAX_PLAYBACK_S;
  for (const range of ranges) {
    const wanted = cutRange(range, { start, end: start + MAX_PLAYBACK_SPAN_S });
    if (!wanted) continue;
    const part = cutRange(wanted, { start: wanted.start, end: wanted.start + left });
    if (part) within.push(part);
    left -= wanted.end - wanted.start;
    if (left <= 0) break;
  }
  const end = Math.ceil(within[within.length - 1].end);
  return { start, end, ranges: within };
}

/** Frigate joins what it has, so the position in the video falls behind the clock at every gap. */
export function timeAt(position: number, { start, end, ranges }: Playback): number {
  let left = Math.max(0, position);
  for (const range of ranges) {
    const length = lengthOf(range);
    if (left < length) return range.start + (left * (range.end - range.start)) / length;
    left -= length;
  }
  return ranges.length > 0 ? ranges[ranges.length - 1].end : clamp(start + left, { start, end });
}

/** Where to find a moment in the video, or null if it is outside. */
export function positionOf(time: number, { start, end, ranges }: Playback): number | null {
  if (time < start || time >= end) return null;
  let position = 0;
  for (const range of ranges) {
    if (time < range.start) return position;
    if (time < range.end) {
      return position + ((time - range.start) * lengthOf(range)) / (range.end - range.start);
    }
    position += lengthOf(range);
  }
  return null;
}

/** How much time without video lies between two moments. */
export function gapBetween(from: number, to: number, ranges: RecordedRange[]): number {
  const recorded = ranges.reduce((total, range) => {
    const part = cutRange(range, { start: from, end: to });
    return total + (part ? part.end - part.start : 0);
  }, 0);
  return Math.max(0, to - from - recorded);
}

export function playbackPath(camera: string, { start, end }: Span): string {
  return `cameras/${camera}/vod/start/${start}/end/${end}/master.m3u8`;
}

export type StillSize = "small" | "full";

export function stillPath(camera: string, time: number, size: StillSize): string {
  return `cameras/${camera}/stills/${Math.floor(time)}/${size}`;
}

export interface Marker extends Span {
  /** The newest event first. */
  events: FeedEvent[];
}

/** Joins events that would touch on the timeline, oldest marker first. */
export function groupMarkers(events: FeedEvent[], span: Span, joinWithinS: number): Marker[] {
  const markers: Marker[] = [];
  const seconds = (iso: string) => Date.parse(iso) / 1000;
  const sorted = [...events].sort((a, b) => seconds(a.startTime) - seconds(b.startTime));
  for (const event of sorted) {
    const eventStart = seconds(event.startTime);
    const eventEnd = event.endTime ? seconds(event.endTime) : span.end;
    if (eventEnd < span.start || eventStart > span.end) continue;
    const [start, end] = [clamp(eventStart, span), clamp(eventEnd, span)];
    const last = markers.at(-1);
    if (last && start - last.end <= joinWithinS) {
      last.end = Math.max(last.end, end);
      last.events.unshift(event);
    } else {
      markers.push({ start, end, events: [event] });
    }
  }
  return markers;
}

/** The parts of a marker that can be watched. */
export const watchableParts = ({ start, end }: Span, ranges: RecordedRange[]): Span[] =>
  // An event without an end yet lasts no time at all.
  ranges.flatMap((range) => cutRange(range, { start, end: Math.max(end, start + 1) }) ?? []);

const TICK_STEPS_S = [
  10,
  60,
  5 * 60,
  15 * 60,
  30 * 60,
  HOUR_S,
  3 * HOUR_S,
  6 * HOUR_S,
  12 * HOUR_S,
];
const DAY_S = 24 * HOUR_S;

/** The smallest step that leaves enough room for a label at every tick. */
export function tickStep(pxPerS: number, roomPx: number): number {
  return TICK_STEPS_S.find((step) => step * pxPerS >= roomPx) ?? DAY_S;
}

/** Moments that are round on the clock, also on days when it changes. */
export function clockTicks({ start, end }: Span, stepS: number): number[] {
  const ticks: number[] = [];
  const day = new Date(start * 1000);
  day.setHours(0, 0, 0, 0);
  while (day.getTime() / 1000 <= end) {
    const midnight = day.getTime() / 1000;
    const date = day.getDate();
    day.setDate(date + 1);
    const nextMidnight = day.getTime() / 1000;
    for (let time = midnight; time < nextMidnight; ) {
      if (time >= start && time <= end) ticks.push(time);
      if (stepS <= HOUR_S) {
        time += stepS;
      } else {
        // Whole hours are added on the clock, so that noon stays noon.
        const next = new Date(time * 1000);
        next.setHours(next.getHours() + stepS / HOUR_S);
        time = next.getTime() / 1000;
      }
    }
  }
  return ticks;
}

export const isMidnight = (time: number): boolean => {
  const date = new Date(time * 1000);
  return date.getHours() + date.getMinutes() + date.getSeconds() === 0;
};

export interface TimelineThumbnail {
  /** Where the picture goes. */
  time: number;
  event: FeedEvent;
}

const INTEREST = ["doorbell", "person", "animal", "car"];

/** The rarer and more important something is, the lower its number. */
export function rankEvent({ label, subLabel }: Pick<FeedEvent, "label" | "subLabel">): number {
  if (label === "person" && subLabel) return 0.5;
  const rank = INTEREST.indexOf(kindOf(label) ?? "");
  return rank < 0 ? INTEREST.length : rank;
}

/** Picks the most interesting event of every stretch that has room for one picture. */
export function pickThumbnails(
  events: FeedEvent[],
  span: Span,
  everyS: number,
): TimelineThumbnail[] {
  const thumbnails: TimelineThumbnail[] = [];
  const seconds = (iso: string) => Date.parse(iso) / 1000;
  const sorted = [...events].sort((a, b) => seconds(a.startTime) - seconds(b.startTime));
  for (const event of sorted) {
    if (event.endTime && seconds(event.endTime) < span.start) continue;
    if (seconds(event.startTime) > span.end) break;
    const time = clamp(seconds(event.startTime), span);
    const last = thumbnails.at(-1);
    if (!last || time - last.time >= everyS) thumbnails.push({ time, event });
    else if (rankEvent(event) <= rankEvent(last.event)) last.event = event;
  }
  return thumbnails;
}

export const previewPath = (camera: string, file: string): string =>
  `cameras/${camera}/previews/${file}`;

/** Stays in step with what the hub allows. */
export const MAX_CLIP_S = 10 * 60;

/** What to save at a moment: a stretch of this length, or all there is when that is less. */
export function suggestClip(time: number, ranges: RecordedRange[], lengthS: number): Span {
  const around =
    ranges.find(({ start, end }) => start <= time && time < end) ??
    // A short clip may just have ended.
    ranges.findLast(({ end }) => end <= time);
  if (!around) return { start: time, end: time + lengthS };
  const start = Math.max(around.start, Math.min(time, around.end - lengthS));
  return { start, end: Math.min(around.end, start + lengthS) };
}

export const clipPath = (camera: string, { start, end }: Span): string =>
  `cameras/${camera}/clip/${Math.floor(start)}/${Math.ceil(end)}`;

/** Such as "2 hours", for saying what was skipped. */
export function describeSpan(seconds: number): string {
  const [count, unit] =
    seconds < 60
      ? [Math.max(1, Math.round(seconds)), "second"]
      : seconds < HOUR_S
        ? [Math.round(seconds / 60), "minute"]
        : seconds < 2 * DAY_S
          ? [Math.round(seconds / HOUR_S), "hour"]
          : [Math.round(seconds / DAY_S), "day"];
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}
