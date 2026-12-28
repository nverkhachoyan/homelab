import { mediaSource } from "./api";
import { CameraPlayer } from "./CameraPlayer";

export interface LiveVideoProps {
  camera: string;
  cameraName: string;
  /** Leaves out the badge, where a title already tells that the picture is live. */
  plain?: boolean;
  onError(): void;
  onReady?(): void;
}

export function LiveVideo({ camera, cameraName, onError, onReady }: LiveVideoProps) {
  return (
    <CameraPlayer
      source={mediaSource(`cameras/${camera}/webrtc`)}
      kind="webrtc"
      live
      label={`Live video from ${cameraName}`}
      onError={onError}
      onReady={onReady}
    />
  );
}
