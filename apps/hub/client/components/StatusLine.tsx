import type { LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { type ThemeColors, useTheme } from "../theme";
import { Icon } from "./Icon";
import { Text } from "./Text";

export type StatusTone = "ok" | "warn" | "err" | "muted" | "accent";

const BACKGROUNDS: Record<StatusTone, keyof ThemeColors> = {
  ok: "okSoft",
  warn: "warnSoft",
  err: "errSoft",
  muted: "surface2",
  accent: "accentSoft",
};

export interface StatusLineProps {
  icon: LucideIcon;
  tone?: StatusTone;
  busy?: boolean;
  title: string;
  detail?: string | false | null;
  /** Reads out the title and detail whenever they change. */
  live?: boolean;
  trailing?: ReactNode;
}

/** One thing and how it is doing, said in words rather than by color alone. */
export function StatusLine({
  icon,
  tone = "muted",
  busy = false,
  title,
  detail,
  live = false,
  trailing,
}: StatusLineProps) {
  const { colors } = useTheme();
  return (
    <View style={styles.row}>
      <View style={[styles.bubble, { backgroundColor: colors[BACKGROUNDS[tone]] }]}>
        {busy ? (
          <ActivityIndicator size="small" color={colors[tone]} />
        ) : (
          <Icon icon={icon} size={17} color={colors[tone]} />
        )}
      </View>
      <View style={styles.main} aria-live={live ? "polite" : undefined}>
        <Text size={14} weight="600">
          {title}
        </Text>
        {detail ? (
          <Text color="muted" size={12.5}>
            {detail}
          </Text>
        ) : null}
      </View>
      {trailing}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 },
  bubble: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  main: { flex: 1, minWidth: 0, gap: 1 },
});
