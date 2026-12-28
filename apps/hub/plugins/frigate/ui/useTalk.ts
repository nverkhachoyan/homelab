import { useCallback, useEffect, useReducer, useRef } from "react";
import { postOffer } from "./api";
import { type Connection, talkToCamera } from "./connection";
import { getRtc, MicrophoneDenied } from "./rtc";
import { IDLE_TALK, type TalkProblem, type TalkState, talkReducer } from "./talkStatus";

/** Nobody means to leave the microphone on for longer. */
const MAX_TALK_MS = 3 * 60_000;

export interface Talk {
  state: TalkState;
  start(): void;
  stop(): void;
}

/** Opens the microphone only while talking, and closes it whenever `allowed` ends. */
export function useTalk(camera: string, allowed: boolean): Talk {
  const [state, dispatch] = useReducer(talkReducer, IDLE_TALK);
  const end = useRef<(() => void) | null>(null);

  const stop = useCallback(() => {
    end.current?.();
    dispatch({ type: "stop" });
  }, []);

  const start = useCallback(() => {
    if (end.current) return;
    const rtc = getRtc();
    let ended = false;
    let microphone: MediaStream | undefined;
    let connection: Connection | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      if (ended) return;
      ended = true;
      end.current = null;
      clearTimeout(timer);
      connection?.close();
      if (microphone) rtc?.release(microphone);
    };
    const fail = (problem: TalkProblem) => {
      if (ended) return;
      finish();
      dispatch({ type: "problem", problem });
    };
    end.current = finish;
    dispatch({ type: "start" });

    const run = async () => {
      if (!rtc) {
        fail("unsupported");
        return;
      }
      let opened: MediaStream;
      try {
        opened = await rtc.openMicrophone();
      } catch (err) {
        fail(err instanceof MicrophoneDenied ? "denied" : "unsupported");
        return;
      }
      // The answer to the permission question can come after talking was given up.
      if (ended) {
        rtc.release(opened);
        return;
      }
      microphone = opened;
      dispatch({ type: "microphone" });
      timer = setTimeout(stop, MAX_TALK_MS);
      connection = talkToCamera(rtc, opened, {
        signal: (sdp) => postOffer(`cameras/${camera}/talk`, sdp),
        onConnected: () => dispatch({ type: "connected" }),
        onLost: () => fail("failed"),
      });
    };
    run().catch(() => fail("failed"));
  }, [camera, stop]);

  useEffect(() => {
    if (!allowed) stop();
  }, [allowed, stop]);
  useEffect(() => stop, [stop]);

  return { state, start, stop };
}
