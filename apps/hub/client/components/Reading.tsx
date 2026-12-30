import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import type { ThemeColors } from "../theme";
import { Text } from "./Text";

export interface ReadingProps {
  /** How something is, in a word or two. */
  value: string;
  detail?: string | false | null;
  detailColor?: keyof ThemeColors;
  trailing?: ReactNode;
}

/** The first thing to read on a card. The line for the detail is always there, even if empty. */
export function Reading({ value, detail, detailColor = "muted", trailing }: ReadingProps) {
  return (
    <View style={styles.row}>
      <View style={styles.main}>
        <Text size={20} weight="700" numberOfLines={1} style={styles.value}>
          {value}
        </Text>
        <Text color={detailColor} size={12.5}>
          {detail || " "}
        </Text>
      </View>
      {trailing}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  main: { flex: 1, minWidth: 0, gap: 1 },
  value: { fontVariant: ["tabular-nums"], letterSpacing: -0.3 },
});
