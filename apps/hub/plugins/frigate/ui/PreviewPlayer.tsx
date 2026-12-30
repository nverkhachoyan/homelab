import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect, useRef } from "react";
import { StyleSheet } from "react-native";
import type { PreviewPlayerProps } from "./player";

/** Shows single pictures of a small video, which is much faster than asking for each of them. */
export function PreviewPlayer({ source, position, onReady }: PreviewPlayerProps) {
  const player = useVideoPlayer(
    { uri: source.uri, headers: source.headers, contentType: "progressive", useCaching: true },
    (created) => {
      created.muted = true;
      created.scrubbingModeOptions = { scrubbingModeEnabled: true };
      created.currentTime = position;
    },
  );
  const shown = useRef(position);
  useEffect(() => {
    if (Math.abs(shown.current - position) < 1) return;
    shown.current = position;
    player.currentTime = position;
  }, [player, position]);

  return (
    <VideoView
      player={player}
      accessible={false}
      nativeControls={false}
      allowsVideoFrameAnalysis={false}
      contentFit="contain"
      // Two surface views on top of each other would hide one of them on Android.
      surfaceType="textureView"
      onFirstFrameRender={onReady}
      style={StyleSheet.absoluteFill}
    />
  );
}
