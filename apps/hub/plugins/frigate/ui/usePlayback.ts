import { type RefObject, useRef, useState } from "react";
import type { RecordedRange } from "../types.js";
import type { PlayerHandle } from "./player";
import {
  NOT_SAVED_YET_S,
  nearestRecorded,
  type Playback,
  playbackFrom,
  positionOf,
  timeAt,
} from "./timeline";

/** Until then the player may still report where it was before a jump. */
const JUMP_MS = 2_000;
const CLOSE_S = 2;

export interface Recording {
  /** Changes with everything that has to be loaded anew. */
  id: number;
  playback: Playback;
}

export interface PlaybackControl {
  /** The moment on screen, or null for live. */
  time: number | null;
  scrubbing: boolean;
  recording: Recording | null;
  /** Whether the player shows the moment it should. */
  settled: boolean;
  paused: boolean;
  player: RefObject<PlayerHandle | null>;
  scrub(time: number): void;
  seek(time: number): void;
  goLive(): void;
  /** Starts over with a new player, for when the picture moves to another place. */
  reload(): void;
  setPaused(paused: boolean): void;
  onReady(): void;
  onTime(position: number): void;
  onEnd(): void;
}

/** Goes back and forth between live video and the recordings of the last day. */
export function usePlayback(ranges: RecordedRange[]): PlaybackControl {
  const [time, setTime] = useState<number | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [settled, setSettled] = useState(false);
  const [paused, setPaused] = useState(false);
  const player = useRef<PlayerHandle>(null);
  const jump = useRef<{ to: number; until: number } | null>(null);

  const goLive = () => {
    setTime(null);
    setScrubbing(false);
    setRecording(null);
    setSettled(false);
    setPaused(false);
  };

  const show = (wanted: number, afresh: boolean) => {
    const newest = Date.now() / 1000 - NOT_SAVED_YET_S;
    const nearest = nearestRecorded(wanted, ranges);
    if (wanted >= newest || nearest === null) {
      goLive();
      return;
    }
    setScrubbing(false);
    setSettled(false);
    setTime(nearest);
    const position = !afresh && recording && positionOf(nearest, recording.playback);
    if (typeof position === "number" && player.current) {
      jump.current = { to: position, until: Date.now() + JUMP_MS };
      player.current.seek(position);
      return;
    }
    const playback = playbackFrom(nearest, ranges);
    jump.current = null;
    setRecording(playback && { id: (recording?.id ?? 0) + 1, playback });
  };

  const seek = (wanted: number) => {
    setPaused(false);
    show(wanted, false);
  };

  return {
    time,
    scrubbing,
    recording,
    settled,
    paused,
    player,
    seek,
    goLive,
    reload() {
      if (time !== null) show(time, true);
    },
    setPaused,
    scrub(next) {
      setScrubbing(true);
      setTime(next);
    },
    onReady() {
      if (!jump.current) setSettled(true);
    },
    onTime(position) {
      if (!recording || scrubbing) return;
      if (jump.current) {
        const { to, until } = jump.current;
        if (Math.abs(position - to) > CLOSE_S && Date.now() < until) return;
        jump.current = null;
      }
      setSettled(true);
      setTime(timeAt(position, recording.playback));
    },
    onEnd() {
      if (recording) seek(recording.playback.end + 1);
    },
  };
}
