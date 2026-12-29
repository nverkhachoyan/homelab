import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect, useImperativeHandle, useRef } from "react";
import { StyleSheet } from "react-native";
import { useInForeground } from "../../../client/sdk";
import type { CameraPlayerProps } from "./player";

const TIME_INTERVAL_S = 0.5;

/** Plays one recording. Give it another key to start over with another one. */
export function CameraPlayer({
  ref,
  source: { uri, headers },
  kind,
  label,
  controls = false,
  paused = false,
  muted = false,
  speed = 1,
  ...callbacks
}: CameraPlayerProps) {
  const latest = useRef(callbacks);
  latest.current = callbacks;

  const player = useVideoPlayer(
    { uri, headers, contentType: kind === "hls" ? "hls" : "progressive" },
    (created) => {
      created.timeUpdateEventInterval = TIME_INTERVAL_S;
      created.muted = muted;
      if (!paused) created.play();
    },
  );

  useImperativeHandle(
    ref,
    () => ({
      seek: (position) => {
        player.currentTime = position;
      },
    }),
    [player],
  );

  useEffect(() => {
    if (paused) player.pause();
    else player.play();
  }, [player, paused]);

  useEffect(() => {
    player.playbackRate = speed;
  }, [player, speed]);

  // iOS pauses videos when the app leaves the screen, and does not start them again.
  const inForeground = useInForeground();
  useEffect(() => {
    if (inForeground && !paused) player.play();
  }, [player, inForeground, paused]);

  useEffect(() => {
    player.muted = muted;
  }, [player, muted]);

  useEffect(() => {
    if (player.status === "error") latest.current.onError?.();
    const subscriptions = [
      player.addListener("statusChange", ({ status }) => {
        if (status === "error") latest.current.onError?.();
        else latest.current.onWaiting?.(status === "loading");
      }),
      player.addListener("timeUpdate", ({ currentTime }) => latest.current.onTime?.(currentTime)),
      player.addListener("playToEnd", () => latest.current.onEnd?.()),
    ];
    return () => {
      for (const subscription of subscriptions) subscription.remove();
    };
  }, [player]);

  return (
    <VideoView
      player={player}
      aria-label={label}
      nativeControls={controls}
      allowsVideoFrameAnalysis={false}
      contentFit="contain"
      fullscreenOptions={{ enable: true }}
      onFirstFrameRender={() => latest.current.onReady?.()}
      style={StyleSheet.absoluteFill}
    />
  );
}
