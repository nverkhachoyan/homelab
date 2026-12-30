import { type RefObject, useEffect, useRef, useState } from "react";
import { useInForeground } from "../../../client/sdk";
import { clockLabel, dayKey } from "./history";
import type { PlayerHandle } from "./player";
import { resolveWish, timeOfWish, type Wish } from "./seek";
import {
  describeSpan,
  gapBetween,
  NOT_SAVED_YET_S,
  type Playback,
  playbackFrom,
  positionOf,
  type Span,
  timeAt,
} from "./timeline";
import { type CameraFootage, useFootage } from "./useFootage";

/** Until then the player may still report where it was before a jump. */
const JUMP_MS = 2_000;
const CLOSE_S = 2;
/** Shorter gaps are over before anyone could read about them. */
const WORTH_SAYING_S = 30;
const NOTICE_MS = 5_000;
const RETRY_MS = 5_000;
/** Someone who comes back later wants to see the door, and not where they stopped. */
const FORGET_MS = 10 * 60_000;
/** A quick swipe over several days should not load all of them. */
const PASSING_MS = 250;

export const SPEEDS = [1, 2, 4, 8];

export interface Recording {
  /** Changes with everything that has to be loaded anew. */
  id: number;
  playback: Playback;
}

export interface PlaybackControl {
  footage: CameraFootage;
  /** The moment on screen, or null for live. */
  time: number | null;
  scrubbing: boolean;
  recording: Recording | null;
  /** Whether the player shows the moment it should. */
  settled: boolean;
  /** Whether it is still being found out what to play. */
  searching: boolean;
  /** Whether there is nothing to play at this moment. */
  missing: boolean;
  paused: boolean;
  speed: number;
  /** Says what was skipped, for a moment. */
  notice: string | null;
  player: RefObject<PlayerHandle | null>;
  scrub(time: number): void;
  go(wish: Wish): void;
  goLive(): void;
  /** Tries again after the video did not load, in case there is something else by now. */
  retry(): void;
  /** Starts over with a new player, for when the picture moves to another place. */
  reload(): void;
  setPaused(paused: boolean): void;
  setSpeed(speed: number): void;
  onReady(): void;
  onTime(position: number): void;
  onEnd(): void;
}

function useSettledKey(key: string, passing: boolean): string {
  const [settled, setSettled] = useState(key);
  useEffect(() => {
    if (!passing) {
      setSettled(key);
      return;
    }
    const timer = setTimeout(() => setSettled(key), PASSING_MS);
    return () => clearTimeout(timer);
  }, [key, passing]);
  return passing ? settled : key;
}

interface PlaybackOptions {
  now: number;
  visible: Span;
  /** What to show first, instead of live. */
  initial: Wish | null;
}

/** Goes back and forth between live video and everything that was recorded. */
export function usePlayback(
  camera: string,
  { now, visible, initial }: PlaybackOptions,
): PlaybackControl {
  const [wish, setWish] = useState<Wish | null>(initial);
  /** A later or earlier day that may have what was wished for. */
  const [searchKey, setSearchKey] = useState<string | null>(null);
  const [time, setTime] = useState<number | null>(initial && timeOfWish(initial, now));
  const [scrubbing, setScrubbing] = useState(false);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [settled, setSettled] = useState(false);
  const [missing, setMissing] = useState(false);
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);
  const player = useRef<PlayerHandle>(null);
  const lastId = useRef(0);
  const jump = useRef<{ to: number; until: number } | null>(null);

  const key = useSettledKey(searchKey ?? dayKey(time === null ? now : time * 1000), scrubbing);
  const footage = useFootage(camera, key, { now, visible });

  const goLive = () => {
    setWish(null);
    setSearchKey(null);
    setTime(null);
    setScrubbing(false);
    setRecording(null);
    setSettled(false);
    setMissing(false);
    setPaused(false);
    setSpeed(1);
    setNotice(null);
  };

  const show = (next: number, afresh: boolean) => {
    setSettled(false);
    setMissing(false);
    setTime(next);
    const position = !afresh && recording && positionOf(next, recording.playback);
    if (typeof position === "number" && player.current) {
      jump.current = { to: position, until: Date.now() + JUMP_MS };
      player.current.seek(position);
      return;
    }
    const playback = playbackFrom(next, footage.ranges);
    jump.current = null;
    lastId.current += 1;
    setRecording(playback && { id: lastId.current, playback });
  };

  const explain = (asked: Wish, found: number) => {
    if (asked.kind === "day" || Math.abs(found - asked.time) < WORTH_SAYING_S) return;
    if (asked.kind === "at") {
      setNotice(`No video at ${clockLabel(asked.time * 1000)}. This is the closest.`);
      return;
    }
    const [from, to] = [Math.min(found, asked.time), Math.max(found, asked.time)];
    const skipped = gapBetween(from, to, footage.ranges);
    if (skipped >= WORTH_SAYING_S) setNotice(`Skipped ${describeSpan(skipped)} without video`);
  };

  const go = (next: Wish) => {
    setScrubbing(false);
    setPaused(false);
    setSearchKey(null);
    setNotice(null);
    setMissing(false);
    setSettled(false);
    setTime(timeOfWish(next, Date.now()));
    setWish(next);
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: only new wishes and new footage matter
  useEffect(() => {
    if (!wish) return;
    const found = resolveWish(wish, footage, Date.now());
    if (found.kind === "load") {
      // The day that is loading already needs no search.
      if (found.key !== key) setSearchKey(found.key);
      return;
    }
    setWish(null);
    setSearchKey(null);
    if (found.kind === "live") {
      goLive();
    } else if (found.kind === "nothing") {
      setTime(timeOfWish(wish, Date.now()));
      setRecording(null);
      setMissing(true);
    } else {
      explain(wish, found.time);
      show(found.time, false);
    }
  }, [wish, footage.rangesOn, footage.eventsOn, footage.days, key]);

  const { error, refresh } = footage;
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const isStuck = wish !== null && error !== null;
  useEffect(() => {
    if (!isStuck) return;
    const timer = setInterval(() => refreshRef.current(), RETRY_MS);
    return () => clearInterval(timer);
  }, [isStuck]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const inForeground = useInForeground();
  const goLiveRef = useRef(goLive);
  goLiveRef.current = goLive;
  const leftAt = useRef<number | null>(null);
  useEffect(() => {
    if (!inForeground) {
      leftAt.current = Date.now();
      return;
    }
    if (leftAt.current !== null && Date.now() - leftAt.current > FORGET_MS) goLiveRef.current();
    leftAt.current = null;
  }, [inForeground]);

  return {
    footage,
    time,
    scrubbing,
    recording,
    settled,
    searching: wish !== null,
    missing,
    paused,
    speed,
    notice,
    player,
    go,
    goLive,
    reload() {
      if (time !== null && recording) show(time, true);
    },
    retry() {
      if (time === null) return;
      refresh();
      setRecording(null);
      go({ kind: "at", time });
    },
    setPaused,
    setSpeed,
    scrub(next) {
      setWish(null);
      setSearchKey(null);
      setNotice(null);
      setMissing(false);
      setScrubbing(true);
      setTime(next);
    },
    onReady() {
      if (!jump.current) setSettled(true);
    },
    onTime(position) {
      if (!recording || scrubbing || wish) return;
      if (jump.current) {
        const { to, until } = jump.current;
        if (Math.abs(position - to) > CLOSE_S && Date.now() < until) return;
        jump.current = null;
      }
      const next = timeAt(position, recording.playback);
      if (settled && time !== null && next > time) {
        const skipped = gapBetween(time, next, recording.playback.ranges);
        if (skipped >= WORTH_SAYING_S) {
          setNotice(`Skipped ${describeSpan(skipped)} without video`);
        }
      }
      setSettled(true);
      setTime(next);
    },
    onEnd() {
      if (!recording || wish) return;
      const { end } = recording.playback;
      // What came in while this was playing is only known after asking again.
      if (end > Date.now() / 1000 - 10 * NOT_SAVED_YET_S) goLive();
      else setWish({ kind: "after", time: end });
    },
  };
}
