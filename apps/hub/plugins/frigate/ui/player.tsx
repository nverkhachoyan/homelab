import { type ComponentType, useState } from "react";
import { useIsActive } from "../../../client/sdk";
import type { MediaSource } from "./api";

export interface CameraPlayerProps {
  source: MediaSource;
  kind: "webrtc" | "hls" | "mp4";
  label: string;
  live?: boolean;
  /** Called once a live picture is on screen. */
  onReady?(): void;
  onError?(): void;
}

export type PlayerState = "loading" | "ready" | "failed";

export const FAILED_MESSAGE = "This video could not be played.";

/** Starts over for each video and retry, and lets go of the video while another page is shown. */
export function createCameraPlayer(Player: ComponentType<CameraPlayerProps & { onRetry(): void }>) {
  return function CameraPlayer(props: CameraPlayerProps) {
    const active = useIsActive();
    const [attempt, setAttempt] = useState(0);
    if (!active) return null;
    return (
      <Player
        key={`${attempt} ${props.source.uri}`}
        {...props}
        onRetry={() => setAttempt((current) => current + 1)}
      />
    );
  };
}
