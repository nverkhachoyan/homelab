/** The microphone is only in use from `connecting` on. */
export type TalkPhase = "idle" | "asking" | "connecting" | "on";
export type TalkProblem = "denied" | "unsupported" | "failed";

export interface TalkState {
  phase: TalkPhase;
  problem: TalkProblem | null;
}

export type TalkEvent =
  | { type: "start" }
  | { type: "microphone" }
  | { type: "connected" }
  | { type: "stop" }
  | { type: "problem"; problem: TalkProblem };

export const IDLE_TALK: TalkState = { phase: "idle", problem: null };

export function talkReducer(state: TalkState, event: TalkEvent): TalkState {
  switch (event.type) {
    case "start":
      return state.phase === "idle" ? { phase: "asking", problem: null } : state;
    case "microphone":
      return state.phase === "asking" ? { phase: "connecting", problem: null } : state;
    case "connected":
      return state.phase === "connecting" ? { phase: "on", problem: null } : state;
    case "stop":
      return state.phase === "idle" ? state : IDLE_TALK;
    case "problem":
      // Someone who has already stopped does not need to hear what went wrong.
      return state.phase === "idle" ? state : { phase: "idle", problem: event.problem };
  }
}

export const isMicrophoneInUse = ({ phase }: TalkState): boolean =>
  phase === "connecting" || phase === "on";

export const TALK_PROBLEMS: Record<TalkProblem, string> = {
  denied: "Homelab Hub may not use the microphone. You can allow it in the settings.",
  unsupported: "The microphone cannot be used here.",
  failed: "Could not reach the doorbell's speaker. Try again.",
};
