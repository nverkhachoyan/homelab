import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { postOffer } from "./api";
import { watchCamera } from "./connection";
import { INITIAL_LIVE, type LiveState, liveReducer, retryDelay } from "./liveStatus";
import { getRtc } from "./rtc";

const STABLE_MS = 10_000;

export interface Live {
  state: LiveState;
  stream: MediaStream | null;
  /** Whether the camera sends sound, or null until that is known. */
  hasSound: boolean | null;
  onPicture(): void;
  retry(): void;
}

/** Keeps a live stream connected while `enabled`, and lets go of it otherwise. */
export function useLive(source: string, enabled: boolean, sound: boolean): Live {
  const [state, dispatch] = useReducer(liveReducer, INITIAL_LIVE);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [hasSound, setHasSound] = useState<boolean | null>(null);
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const { phase, attempt } = state;

  // biome-ignore lint/correctness/useExhaustiveDependencies: each attempt is a new connection
  useEffect(() => {
    dispatch({ type: "open" });
    if (!enabled) return;
    const rtc = getRtc();
    if (!rtc) {
      dispatch({ type: "lost" });
      return;
    }
    const connection = watchCamera(rtc, {
      signal: (sdp) => postOffer(`cameras/${source}/webrtc`, sdp),
      onStream: (next, withSound) => {
        for (const track of next.getAudioTracks()) track.enabled = soundRef.current;
        setStream(next);
        setHasSound(withSound);
      },
      onLost: () => dispatch({ type: "lost" }),
    });
    return () => {
      connection.close();
      setStream(null);
    };
  }, [source, enabled, attempt]);

  useEffect(() => {
    if (!enabled) dispatch({ type: "reset" });
  }, [enabled]);

  useEffect(() => {
    for (const track of stream?.getAudioTracks() ?? []) track.enabled = sound;
  }, [stream, sound]);

  useEffect(() => {
    if (!enabled || phase === "connecting") return;
    const timer =
      phase === "live"
        ? setTimeout(() => dispatch({ type: "stable" }), STABLE_MS)
        : setTimeout(() => dispatch({ type: "retry" }), retryDelay(state));
    return () => clearTimeout(timer);
  }, [enabled, phase, state]);

  return {
    state,
    stream: phase === "waiting" ? null : stream,
    hasSound,
    onPicture: useCallback(() => dispatch({ type: "picture" }), []),
    retry: useCallback(() => dispatch({ type: "retry" }), []),
  };
}
