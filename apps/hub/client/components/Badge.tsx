import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { type ThemeColors, useTheme } from "../theme";
import { TextOrNode } from "./Text";

export type BadgeTone = "ok" | "warn" | "err" | "muted" | "accent";

const BACKGROUNDS: Record<BadgeTone, keyof ThemeColors> = {
  ok: "okSoft",
  warn: "warnSoft",
  err: "errSoft",
  muted: "surface2",
  accent: "accentSoft",
};

export function Badge({ tone, children }: { tone: BadgeTone; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.badge, { backgroundColor: colors[BACKGROUNDS[tone]] }]}>
      <TextOrNode color={tone} size={11.5} weight="500" style={styles.text}>
        {children}
      </TextOrNode>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "center",
    flexShrink: 0,
    gap: 4,
    paddingVertical: 2,
    paddingHorizontal: 8,
    borderRadius: 999,
  },
  text: { lineHeight: 16, fontVariant: ["tabular-nums"] },
});
