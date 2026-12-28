export type LivePhase = "connecting" | "live" | "waiting";

export interface LiveState {
  phase: LivePhase;
  /** Goes up with every connection, which starts the next one. */
  attempt: number;
  /** Connections in a row that ended without staying up. */
  failures: number;
}

export type LiveEvent =
  /** The first frame of this attempt is on screen. */
  | { type: "picture" }
  /** The picture has kept moving for a while. */
  | { type: "stable" }
  | { type: "lost" }
  | { type: "retry" }
  /** A connection is being made. */
  | { type: "open" }
  /** Nobody is watching any more. */
  | { type: "reset" };

export const INITIAL_LIVE: LiveState = { phase: "connecting", attempt: 0, failures: 0 };

const RETRY_DELAYS_MS = [500, 2_000, 5_000, 15_000, 30_000];
/** From here on, new still images are more useful than the last one. */
const FALLBACK_FAILURES = 2;

export function liveReducer(state: LiveState, event: LiveEvent): LiveState {
  switch (event.type) {
    case "picture":
      return state.phase === "connecting" ? { ...state, phase: "live" } : state;
    case "stable":
      return state.phase === "live" ? { ...state, failures: 0 } : state;
    case "lost":
      return state.phase === "waiting"
        ? state
        : { ...state, phase: "waiting", failures: state.failures + 1 };
    case "retry":
      return state.phase === "waiting"
        ? { ...state, phase: "connecting", attempt: state.attempt + 1 }
        : state;
    case "open":
      return state.phase === "connecting" ? state : { ...state, phase: "connecting" };
    case "reset":
      return state.phase === "connecting" && state.failures === 0
        ? state
        : { ...state, phase: "connecting", failures: 0 };
  }
}

export function retryDelay({ failures }: LiveState): number {
  const index = Math.min(Math.max(failures, 1), RETRY_DELAYS_MS.length) - 1;
  return RETRY_DELAYS_MS[index];
}

export type LiveStatus = "connecting" | "live" | "reconnecting" | "stills" | "offline";

export interface LiveConditions {
  /** Whether Frigate receives the camera's pictures, or null if unknown. */
  online: boolean | null;
  /** Whether still images arrive while there is no video. */
  stillsWork: boolean;
}

export function describeLive(
  { phase, failures }: LiveState,
  { online, stillsWork }: LiveConditions,
): LiveStatus {
  if (phase === "live") return "live";
  if (online === false) return "offline";
  if (failures === 0) return "connecting";
  if (failures < FALLBACK_FAILURES) return "reconnecting";
  return stillsWork ? "stills" : "offline";
}
