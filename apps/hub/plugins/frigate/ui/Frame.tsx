import type { ReactNode } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Button, metrics, Text } from "../../../client/sdk";

/** Holds a picture or video, either in 16:9 or in all the space there is. */
export function Frame({ fill = false, children }: { fill?: boolean; children: ReactNode }) {
  return <View style={[styles.frame, fill ? styles.fill : styles.wide]}>{children}</View>;
}

export function LoadingOverlay() {
  return (
    <View role="status" aria-label="Loading" pointerEvents="none" style={styles.overlay}>
      <ActivityIndicator color="#ffffff" />
    </View>
  );
}

export function MessageOverlay({ message, onRetry }: { message: string; onRetry?(): void }) {
  return (
    <View role="alert" style={[styles.overlay, styles.opaque]}>
      <Text size={13} style={styles.message}>
        {message}
      </Text>
      {onRetry && (
        <Button variant="primary" onPress={onRetry}>
          Retry
        </Button>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: "100%",
    overflow: "hidden",
    borderRadius: metrics.controlRadius,
    backgroundColor: "#000000",
  },
  wide: { aspectRatio: 16 / 9 },
  fill: { flex: 1, minHeight: 0 },
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    padding: 16,
  },
  opaque: { backgroundColor: "#000000" },
  message: { color: "#ffffff", textAlign: "center" },
});
