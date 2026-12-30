import { useMemo } from "react";
import { usePolling } from "../../../client/sdk";
import type { RecordedDay, RecordedRange } from "../types.js";
import { eventsOf, getActivity, REFRESH_MS, recordedDaysOf, recordingsOf, TOPIC } from "./api";
import { type FeedEvent, fromRecording, listEvents } from "./events";
import { type Day, dayBefore, dayFrom } from "./history";
import type { Footage } from "./seek";
import { assumeOngoing, joinRanges, type Span } from "./timeline";

/** Days that are over only change when Frigate makes room. */
const PAST_REFRESH_MS = 5 * 60_000;

interface LoadedDay {
  day: Day;
  ranges: RecordedRange[] | null;
  events: FeedEvent[] | null;
  error: string | null;
  refresh(): void;
}

interface DayOptions {
  /** Whether its recordings are needed, and not only its events. */
  recordings: boolean;
}

function useDay(camera: string, day: Day, { recordings }: DayOptions): LoadedDay {
  const isToday = day.ago === 0;
  const refreshMs = isToday ? REFRESH_MS : PAST_REFRESH_MS;
  const ranges = usePolling(recordingsOf(day, camera), refreshMs, { enabled: recordings });
  const events = usePolling(eventsOf(day), refreshMs, isToday ? TOPIC : undefined);
  const activity = usePolling(getActivity, REFRESH_MS, { ...TOPIC, enabled: isToday });

  const own = useMemo(() => {
    if (!events.data) return null;
    const listed = isToday
      ? listEvents(events.data, activity.data, Date.now())
      : events.data.map((event) => fromRecording(event));
    return listed.filter((event) => event.camera === camera);
  }, [events.data, activity.data, isToday, camera]);

  const refresh = () => {
    void ranges.refresh();
    void events.refresh();
  };
  return { day, ranges: ranges.data, events: own, error: ranges.error ?? events.error, refresh };
}

export interface CameraFootage extends Footage {
  /** The day it was asked for. */
  day: Day;
  /** Whatever is known of the days around it as well, oldest first. */
  ranges: RecordedRange[];
  events: FeedEvent[];
  /** The events of that day, newest first, or null while loading. */
  dayEvents: FeedEvent[] | null;
  recordedDays: RecordedDay[] | null;
  /** Why the day could not be loaded. */
  error: string | null;
  /** The day before it, unless that has no video. */
  olderKey: string | undefined;
  refresh(): void;
}

/**
 * Loads one day, and what lies next to it: the events of the nearest days with video, and their
 * recordings once they are in view.
 */
export function useFootage(
  camera: string,
  key: string,
  { now, visible }: { now: number; visible: Span },
): CameraFootage {
  const { data: recordedDays, refresh: refreshDays } = usePolling(
    recordedDaysOf(camera),
    PAST_REFRESH_MS,
  );
  const today = dayBefore(now, 0);
  const todayKey = today.key;
  const days = useMemo(() => recordedDays?.map(({ day }) => day) ?? null, [recordedDays]);
  const { ago } = dayFrom(key, now);
  const dayBeforeKey = dayBefore(now, ago + 1).key;
  const olderKey = days ? days.findLast((day) => day < key) : dayBeforeKey;
  const newerKey =
    ago === 0 ? key : (days?.find((day) => day > key) ?? dayBefore(now, ago - 1).key);
  const isVisible = ({ start, end }: Day) =>
    start / 1000 < visible.end && end / 1000 > visible.start;

  const older = dayFrom(olderKey ?? dayBeforeKey, now);
  const newer = dayFrom(newerKey, now);
  const chosen = useDay(camera, dayFrom(key, now), { recordings: true });
  const slots = [
    useDay(camera, older, { recordings: isVisible(older) }),
    chosen,
    useDay(camera, newer, { recordings: isVisible(newer) }),
    useDay(camera, today, { recordings: true }),
  ];

  const contents = slots.flatMap(({ ranges, events }) => [ranges, events]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the contents say when a slot changed
  const loaded = useMemo(() => {
    const byKey = new Map(slots.map((slot) => [slot.day.key, slot]));
    const known = [...byKey.values()].sort((a, b) => a.day.start - b.day.start);
    const ranges = assumeOngoing(joinRanges(known.map((slot) => slot.ranges ?? [])), now / 1000);
    const eventTimes = (events: FeedEvent[]) =>
      events.map(({ startTime }) => Date.parse(startTime) / 1000).sort((a, b) => a - b);
    return {
      ranges,
      events: known.flatMap((slot) => slot.events ?? []),
      rangesOn: (day: string) => (byKey.get(day)?.ranges ? ranges : null),
      eventsOn: (day: string) => {
        const slot = byKey.get(day);
        // Without events, a day can still be watched from its start.
        if (slot?.error) return eventTimes(slot.events ?? []);
        return slot?.events ? eventTimes(slot.events) : null;
      },
    };
  }, [camera, key, olderKey, newerKey, todayKey, now, chosen.error, ...contents]);

  return {
    ...loaded,
    day: chosen.day,
    dayEvents: chosen.events,
    days,
    recordedDays,
    olderKey,
    error: chosen.ranges && chosen.events ? null : chosen.error,
    refresh: () => {
      chosen.refresh();
      void refreshDays();
    },
  };
}
