import { StyleSheet, View } from "react-native";
import type { Tone } from "../../server/types.js";
import { useTheme } from "../theme";

export function StatusDot({ tone }: { tone: Tone }) {
  const { colors } = useTheme();
  return <View aria-hidden style={[styles.dot, { backgroundColor: colors[tone] }]} />;
}

const styles = StyleSheet.create({
  dot: { width: 8, height: 8, borderRadius: 999 },
});
