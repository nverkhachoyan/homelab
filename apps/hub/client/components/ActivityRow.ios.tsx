import { StyleSheet, View } from "react-native";
import type { ActivityEntry } from "../../server/types.js";
import { describeSource } from "../lib/activity";
import { separatorWidth, useTheme } from "../theme";
import { Text } from "./Text";

interface ActivityRowProps {
  entry: ActivityEntry;
  time: string;
  isLast: boolean;
}

export function ActivityRow({ entry, time, isLast }: ActivityRowProps) {
  const { colors } = useTheme();
  return (
    <View style={styles.row}>
      <View aria-hidden style={[styles.dot, { backgroundColor: colors[entry.tone] }]} />
      <View
        style={[
          styles.body,
          { borderColor: colors.border, borderBottomWidth: isLast ? 0 : separatorWidth },
        ]}
      >
        <View style={styles.main}>
          <Text size={13.5}>{entry.title}</Text>
          <Text color="muted" size={12}>
            {describeSource(entry)}
          </Text>
        </View>
        <Text color="muted" size={12} style={styles.time}>
          {time}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 12, paddingLeft: 16 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 17 },
  body: { flex: 1, flexDirection: "row", gap: 10, paddingVertical: 11, paddingRight: 16 },
  main: { flex: 1, minWidth: 0, gap: 1 },
  time: { flexShrink: 0, lineHeight: 20, fontVariant: ["tabular-nums"] },
});
