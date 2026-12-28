import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect, useRef, useState } from "react";
import { StyleSheet } from "react-native";
import { LoadingOverlay, MessageOverlay } from "./Frame";
import { createCameraPlayer, FAILED_MESSAGE, type PlayerState } from "./player";

export const CameraPlayer = createCameraPlayer(function NativePlayer({
  source: { uri, headers },
  kind,
  label,
  live = false,
  onError,
  onRetry,
}) {
  const [state, setState] = useState<PlayerState>("loading");
  const reportError = useRef(onError);
  reportError.current = onError;

  const player = useVideoPlayer(
    kind === "webrtc"
      ? null
      : { uri, headers, contentType: kind === "hls" ? "hls" : "progressive" },
    (created) => {
      created.muted = live;
      created.play();
    },
  );

  useEffect(() => {
    if (kind === "webrtc") {
      setState("failed");
      reportError.current?.();
      return;
    }
    const update = (status: typeof player.status) => {
      if (status === "readyToPlay") setState("ready");
      if (status !== "error") return;
      setState("failed");
      reportError.current?.();
    };
    update(player.status);
    const subscription = player.addListener("statusChange", ({ status }) => update(status));
    return () => subscription.remove();
  }, [player, kind]);

  return (
    <>
      <VideoView
        player={player}
        aria-label={label}
        nativeControls
        contentFit="contain"
        requiresLinearPlayback={live}
        fullscreenOptions={{ enable: true }}
        style={StyleSheet.absoluteFill}
      />
      {state === "loading" && <LoadingOverlay />}
      {state === "failed" && !onError && (
        <MessageOverlay message={FAILED_MESSAGE} onRetry={onRetry} />
      )}
    </>
  );
});
