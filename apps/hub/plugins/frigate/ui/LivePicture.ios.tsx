import { useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Text, useIsActive } from "../../../client/sdk";
import { LatestFrame } from "./LatestFrame";
import { LiveVideo, type LiveVideoProps } from "./LiveVideo";

const STILL_MS = 30_000;

function ActivePicture(props: LiveVideoProps) {
  const { camera, cameraName, plain = false } = props;
  const [ready, setReady] = useState(false);
  return (
    <>
      {!ready && (
        <LatestFrame
          camera={camera}
          label={`Latest image from ${cameraName}`}
          intervalMs={STILL_MS}
          refreshCount={0}
        />
      )}
      <LiveVideo {...props} onReady={() => setReady(true)} />
      {!plain && (
        <View role="status" style={styles.badge}>
          {ready ? (
            <View style={styles.dot} />
          ) : (
            <ActivityIndicator size="small" color="#ffffff" style={styles.spinner} />
          )}
          <Text size={11} weight="700" style={styles.text}>
            {ready ? "LIVE" : "Connecting"}
          </Text>
        </View>
      )}
    </>
  );
}

/**
 * Shows the last still until the first frame of the video arrives. The video lets go of its stream
 * while another page is shown, so coming back starts over as well.
 */
export function LivePicture(props: LiveVideoProps) {
  return useIsActive() ? <ActivePicture {...props} /> : null;
}

const styles = StyleSheet.create({
  badge: {
    position: "absolute",
    top: 10,
    left: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 999,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
    pointerEvents: "none",
  },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#ff453a" },
  spinner: { width: 12, height: 12, transform: [{ scale: 0.6 }] },
  text: { color: "#ffffff" },
});
