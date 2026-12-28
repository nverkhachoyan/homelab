import { useState } from "react";
import { StyleSheet, View } from "react-native";
import type { FrigateCameraSummary } from "../types.js";
import { LoadingOverlay, MessageOverlay } from "./Frame";
import { LatestFrame } from "./LatestFrame";
import type { LiveStatus } from "./liveStatus";
import { getRtc } from "./rtc";
import type { Live } from "./useLive";

const FALLBACK_FRAME_MS = 1_000;

interface LiveSurfaceProps {
  camera: FrigateCameraSummary;
  live: Live;
  status: LiveStatus;
  sound: boolean;
  onStill(works: boolean): void;
}

/** Shows live video, and the latest still image whenever there is none. */
export function LiveSurface({ camera, live, status, sound, onStill }: LiveSurfaceProps) {
  const [hasStill, setHasStill] = useState(false);
  const Picture = getRtc()?.Picture;
  const isLive = status === "live";
  const label = `Live video from ${camera.friendlyName}`;
  return (
    <View style={StyleSheet.absoluteFill}>
      {live.stream && Picture && (
        <Picture stream={live.stream} label={label} sound={sound} onPicture={live.onPicture} />
      )}
      {!isLive && (
        <View style={[StyleSheet.absoluteFill, styles.cover]}>
          <LatestFrame
            camera={camera.name}
            label={`Latest image from ${camera.friendlyName}`}
            intervalMs={status === "stills" ? FALLBACK_FRAME_MS : null}
            onSettled={(loaded) => {
              setHasStill(loaded);
              onStill(loaded);
            }}
          />
          {status === "offline" ? (
            <MessageOverlay
              message={`${camera.friendlyName} is offline. This keeps trying to reach it.`}
              onRetry={live.retry}
              translucent={hasStill}
            />
          ) : (
            status !== "stills" && <LoadingOverlay />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ cover: { backgroundColor: "#000000" } });
