import { describeEvent, type FeedEvent } from "./events.ts";
import { rankEvent } from "./timeline.ts";

/** Things seen around the same time, which people remember as one visit. */
export interface Moment {
  id: string;
  /** Seconds since 1970. */
  start: number;
  /** Null while something is still there. */
  end: number | null;
  /** What it is about, such as the person rather than their car. */
  main: FeedEvent;
  /** The most important first. */
  events: FeedEvent[];
  /** Whether there is video of it. */
  hasVideo: boolean;
}

const JOIN_S = 15;
/** A car that stays parked for hours should not swallow everyone who walks past it. */
const MAX_PULL_S = 60;
const MAX_MOMENT_S = 5 * 60;

const seconds = (iso: string) => Date.parse(iso) / 1000;

function toMoment(events: FeedEvent[]): Moment {
  const ranked = [...events].sort((a, b) => rankEvent(a) - rankEvent(b));
  const [main] = ranked;
  const ends = events.map(({ endTime }) => (endTime ? seconds(endTime) : null));
  return {
    id: events[0].id,
    start: seconds(events[0].startTime),
    end: ends.reduce<number | null>(
      (latest, end) => (latest === null || end === null ? null : Math.max(latest, end)),
      0,
    ),
    main,
    events: ranked,
    hasVideo: events.some(({ clip }) => clip !== null),
  };
}

/** Groups what was seen into moments, newest first. */
export function groupMoments(events: FeedEvent[]): Moment[] {
  const moments: FeedEvent[][] = [];
  let first = 0;
  let reach = 0;
  for (const event of [...events].sort((a, b) => seconds(a.startTime) - seconds(b.startTime))) {
    const start = seconds(event.startTime);
    const end = Math.min(event.endTime ? seconds(event.endTime) : start, start + MAX_PULL_S);
    const current = moments.at(-1);
    if (current && start - reach <= JOIN_S && start - first <= MAX_MOMENT_S) {
      current.push(event);
      reach = Math.max(reach, end);
    } else {
      moments.push([event]);
      first = start;
      reach = end;
    }
  }
  return moments.map(toMoment).reverse();
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** Such as "Doorbell ring, person and car". */
export function describeMoment({ events }: Pick<Moment, "events">): string {
  const names = [
    ...new Map(
      events.map((event) => {
        const name = describeEvent(event);
        return [name, event.label === "person" && event.subLabel ? name : lowerFirst(name)];
      }),
    ),
  ];
  // Someone who was recognized is also seen as a person until then.
  const known = events.some(({ label, subLabel }) => label === "person" && subLabel);
  const shown = names.filter(([name]) => !(known && name === "Person"));
  const [[first] = [""], ...others] = shown;
  if (others.length === 0) return first;
  const rest = others.map(([, name]) => name);
  const last = rest.pop();
  return `${[first, ...rest].join(", ")} and ${last}`;
}

/** The moment before or after another one, skipping those without video. */
export function neighborMoment(
  moments: Moment[],
  time: number,
  direction: "previous" | "next",
): Moment | null {
  // Playback starts a little before a moment, and going back from there should leave it.
  const margin = 5;
  const watchable = moments.filter(({ hasVideo }) => hasVideo);
  if (direction === "previous") return watchable.find(({ start }) => start < time - margin) ?? null;
  return watchable.findLast(({ start }) => start > time + margin) ?? null;
}

/** The moment that is on screen. */
export function momentAt(moments: Moment[], time: number, leadInS: number): Moment | null {
  return (
    moments.find(
      ({ start, end }) =>
        time >= start - leadInS - 1 && time <= Math.min(end ?? start, start + MAX_MOMENT_S) + 5,
    ) ?? null
  );
}
