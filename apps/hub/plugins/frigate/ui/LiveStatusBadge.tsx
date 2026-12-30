import { StyleSheet, View } from "react-native";
import { Text } from "../../../client/sdk";
import type { LiveStatus } from "./liveStatus";

const LIVE_RED = "#ff453a";
const LABELS: Record<LiveStatus, string> = {
  connecting: "Connecting",
  live: "Live",
  reconnecting: "Reconnecting",
  stills: "Still images",
  offline: "Offline",
};
const DOTS: Record<LiveStatus, string> = {
  connecting: "#ffd60a",
  live: LIVE_RED,
  reconnecting: "#ffd60a",
  stills: "#ffd60a",
  offline: "#98989d",
};

export function PictureBadge({ dot, children }: { dot?: string; children: string }) {
  return (
    <View style={styles.badge}>
      {dot && <View style={[styles.dot, { backgroundColor: dot }]} />}
      <Text
        size={12}
        weight="600"
        numberOfLines={1}
        maxFontSizeMultiplier={1.4}
        style={styles.text}
      >
        {children}
      </Text>
    </View>
  );
}

export function LiveStatusBadge({ status }: { status: LiveStatus }) {
  return (
    <View role="status" aria-label={LABELS[status]}>
      <PictureBadge dot={DOTS[status]}>{LABELS[status]}</PictureBadge>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 14,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  text: { color: "#ffffff", fontVariant: ["tabular-nums"] },
});
