import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Text, TextOrNode } from "./Text";

export interface StatProps {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  tone?: "accent" | "muted";
}

export function Stat({ label, value, detail, tone }: StatProps) {
  return (
    <View style={styles.stat}>
      <Text color="muted" size={12}>
        {label}
      </Text>
      <TextOrNode color={tone ?? "text"} size={17} weight="600" style={styles.value}>
        {value}
      </TextOrNode>
      {detail ? (
        <TextOrNode color="muted" size={12}>
          {detail}
        </TextOrNode>
      ) : null}
    </View>
  );
}

export function StatRow({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 12 },
  stat: { flex: 1, minWidth: 0, gap: 2 },
  value: { letterSpacing: -0.3, fontVariant: ["tabular-nums"] },
});
