import type { RecordedRange } from "../types.js";
import type { FeedEvent } from "./events";
import { kindOf } from "./history.ts";

export const DAY_S = 24 * 60 * 60;
/** Frigate fails to list a whole day at once, and an hour loads quickly. */
const MAX_PLAYBACK_S = 60 * 60;
/** Frigate saves about ten seconds at a time, so the newest moments cannot be played yet. */
export const NOT_SAVED_YET_S = 20;

export interface Span {
  start: number;
  end: number;
}

/** A stretch of recordings to play, in which gaps are skipped. */
export interface Playback extends Span {
  ranges: RecordedRange[];
}

const clamp = (value: number, { start, end }: Span) => Math.min(Math.max(value, start), end);

/** The last day that can be played, up to the newest saved moment. */
export function timelineSpan(nowS: number): Span {
  const end = Math.floor(nowS) - NOT_SAVED_YET_S;
  return { start: end - DAY_S, end };
}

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
  const limit = start + MAX_PLAYBACK_S;
  const within = ranges
    .filter((range) => range.end > start && range.start < limit)
    .map((range) => ({ start: Math.max(range.start, start), end: Math.min(range.end, limit) }));
  const end = Math.ceil(within[within.length - 1].end);
  return { start, end, ranges: within };
}

/** Frigate joins what it has, so the position in the video falls behind the clock at every gap. */
export function timeAt(position: number, { start, end, ranges }: Playback): number {
  let left = Math.max(0, position);
  for (const range of ranges) {
    const length = range.end - range.start;
    if (left < length) return range.start + left;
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
    if (time < range.end) return position + time - range.start;
    position += range.end - range.start;
  }
  return null;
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

/** The event before or after a moment, for jumping between them. */
export function neighborMarker(
  markers: Marker[],
  time: number,
  direction: "previous" | "next",
): Marker | null {
  // Playback starts a little before an event, and going back from there should leave it.
  const margin = 5;
  if (direction === "next") return markers.find(({ start }) => start > time + margin) ?? null;
  return markers.findLast(({ start }) => start < time - margin) ?? null;
}

export function hourTicks({ start, end }: Span, everyHours = 1): number[] {
  const first = new Date(start * 1000);
  first.setMinutes(0, 0, 0);
  const ticks: number[] = [];
  // Going through Date keeps the ticks on the hour when the clocks change.
  for (const date = first; date.getTime() / 1000 <= end; date.setHours(date.getHours() + 1)) {
    const time = date.getTime() / 1000;
    if (time >= start && date.getHours() % everyHours === 0) ticks.push(time);
  }
  return ticks;
}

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
  for (const { start, events: joined } of groupMarkers(events, span, 0)) {
    const event = joined.reduce((best, next) => (rankEvent(next) <= rankEvent(best) ? next : best));
    const last = thumbnails.at(-1);
    if (!last || start - last.time >= everyS) thumbnails.push({ time: start, event });
    else if (rankEvent(event) < rankEvent(last.event)) last.event = event;
  }
  return thumbnails;
}
