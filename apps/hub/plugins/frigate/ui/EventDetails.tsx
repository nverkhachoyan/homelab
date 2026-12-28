import { StyleSheet, View } from "react-native";
import { formatRunTime, formatWhen, metrics, Text, useTheme } from "../../../client/sdk";
import type { FeedEvent } from "./events";

export function describeLength({ recorded, startTime, endTime }: FeedEvent): string | null {
  if (!recorded) return null;
  if (!endTime) return "Still going";
  const seconds = Math.round((Date.parse(endTime) - Date.parse(startTime)) / 1000);
  return formatRunTime(Math.max(1, seconds));
}

export function EventDetails({ event, cameraName }: { event: FeedEvent; cameraName: string }) {
  const { colors, scheme } = useTheme();
  const rows = [
    ["Camera", cameraName],
    ["Started", formatWhen(event.startTime)],
    ["Length", describeLength(event)],
    ["Announced on Echo", event.announced ? "Yes" : "No"],
  ].filter(([, value]) => value !== null);
  return (
    <View
      style={[
        styles.group,
        { backgroundColor: scheme === "dark" ? colors.surface2 : colors.surface },
      ]}
    >
      {rows.map(([label, value], index) => (
        <View
          key={label}
          style={[
            styles.row,
            {
              borderColor: colors.border,
              borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
            },
          ]}
        >
          <Text size={13.5}>{label}</Text>
          <Text color="muted" size={13.5} style={styles.value}>
            {value}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { paddingLeft: 16, borderRadius: metrics.radius, borderCurve: "continuous" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    minHeight: 50,
    paddingRight: 16,
  },
  value: { flexShrink: 1, textAlign: "right", fontVariant: ["tabular-nums"] },
});
