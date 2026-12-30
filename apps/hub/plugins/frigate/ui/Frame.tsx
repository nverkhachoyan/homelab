import type { ReactNode } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Button, metrics, Text } from "../../../client/sdk";

export const DEFAULT_ASPECT = 16 / 9;

interface FrameProps {
  aspectRatio?: number | null;
  /** Takes all the space there is instead. */
  fill?: boolean;
  /** For a picture that something else already gives its corners. */
  square?: boolean;
  children: ReactNode;
}

export function Frame({ aspectRatio, fill = false, square = false, children }: FrameProps) {
  return (
    <View
      style={[
        styles.frame,
        square && styles.square,
        fill ? styles.fill : { aspectRatio: aspectRatio ?? DEFAULT_ASPECT },
      ]}
    >
      {children}
    </View>
  );
}

export function LoadingOverlay() {
  return (
    <View role="status" aria-label="Loading" pointerEvents="none" style={styles.overlay}>
      <ActivityIndicator color="#ffffff" />
    </View>
  );
}

interface MessageOverlayProps {
  message: string;
  /** Lets the picture below show through. */
  translucent?: boolean;
  onRetry?(): void;
}

export function MessageOverlay({ message, translucent = false, onRetry }: MessageOverlayProps) {
  return (
    <View role="alert" style={[styles.overlay, translucent ? styles.dimmed : styles.opaque]}>
      <Text size={13} style={styles.message}>
        {message}
      </Text>
      {onRetry && (
        <Button variant="primary" onPress={onRetry}>
          Try now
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
  square: { borderRadius: 0 },
  fill: { flex: 1, minHeight: 0 },
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    padding: 16,
  },
  opaque: { backgroundColor: "#000000" },
  dimmed: { backgroundColor: "rgba(0, 0, 0, 0.6)" },
  message: { color: "#ffffff", textAlign: "center" },
});
