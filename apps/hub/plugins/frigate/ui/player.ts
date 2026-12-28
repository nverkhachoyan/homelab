import type { Ref } from "react";
import type { MediaSource } from "./api";

export interface PlayerHandle {
  /** Jumps to a position in seconds. */
  seek(position: number): void;
}

export interface CameraPlayerProps {
  ref?: Ref<PlayerHandle>;
  source: MediaSource;
  kind: "hls" | "mp4";
  label: string;
  /** Shows the platform's own controls. */
  controls?: boolean;
  paused?: boolean;
  muted?: boolean;
  /** The position in seconds, about twice a second while it plays. */
  onTime?(position: number): void;
  /** Called once there is a picture. */
  onReady?(): void;
  onEnd?(): void;
  onError?(): void;
}
