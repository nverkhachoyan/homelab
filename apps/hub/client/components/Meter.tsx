import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useTheme } from "../theme";
import { Text, TextOrNode } from "./Text";

export type MeterTone = "ok" | "warn" | "err";

const clamp = (percent: number) => Math.max(0, Math.min(100, percent));

export interface MeterProps {
  label: ReactNode;
  detail?: ReactNode;
  percent: number;
  tone?: MeterTone;
}

export function Meter({ label, detail, percent, tone }: MeterProps) {
  const { colors } = useTheme();
  return (
    <View style={styles.meter}>
      <View style={styles.head}>
        <View style={styles.label}>
          <TextOrNode size={13} numberOfLines={1} style={styles.shrink}>
            {label}
          </TextOrNode>
          {detail ? (
            <TextOrNode color="muted" size={12} numberOfLines={1} style={styles.shrink}>
              · {detail}
            </TextOrNode>
          ) : null}
        </View>
        <Text
          color={tone === "warn" || tone === "err" ? tone : "text"}
          size={13}
          weight="600"
          style={styles.numbers}
        >
          {Math.round(percent)}%
        </Text>
      </View>
      <View style={[styles.track, { backgroundColor: colors.surface2 }]}>
        <View
          style={[
            styles.fill,
            {
              width: `${clamp(percent)}%`,
              backgroundColor: tone ? colors[tone] : colors.accentStrong,
            },
          ]}
        />
      </View>
    </View>
  );
}

export interface InlineMeterProps {
  label: string;
  percent: number | null;
  warnAt?: number;
  errAt?: number;
}

export function InlineMeter({ label, percent, warnAt = 80, errAt = 95 }: InlineMeterProps) {
  const { colors } = useTheme();
  const level = percent ?? 0;
  const fill = level >= errAt ? colors.err : level >= warnAt ? colors.warn : colors.accent;
  return (
    <View style={styles.inline}>
      <Text color="muted" size={12} style={styles.numbers}>
        {label} {percent === null ? "—" : `${Math.round(percent)}%`}
      </Text>
      {percent !== null && (
        <View aria-hidden style={[styles.inlineTrack, { backgroundColor: colors.surface2 }]}>
          <View style={[styles.fill, { width: `${clamp(percent)}%`, backgroundColor: fill }]} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  meter: { gap: 5 },
  head: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 10,
  },
  label: { flexDirection: "row", alignItems: "baseline", gap: 6, flexShrink: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  numbers: { flexShrink: 0, fontVariant: ["tabular-nums"] },
  track: { height: 5, borderRadius: 999, overflow: "hidden" },
  fill: { height: "100%", borderRadius: 999 },
  inline: { flexDirection: "row", alignItems: "center", gap: 6 },
  inlineTrack: { width: 44, height: 4, borderRadius: 999, overflow: "hidden" },
});
