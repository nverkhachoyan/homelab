import { useEffect, useRef } from "react";
import { Animated, type DimensionValue, Platform, StyleSheet, View } from "react-native";
import { useReducedMotion } from "../hooks/useReducedMotion";
import { useTheme } from "../theme";

export interface SkeletonProps {
  width?: DimensionValue;
  height?: number;
  radius?: number;
}

export function Skeleton({ width = "100%", height = 14, radius = 5 }: SkeletonProps) {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const shine = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reducedMotion) {
      shine.setValue(0);
      return;
    }
    const step = (toValue: number) =>
      Animated.timing(shine, {
        toValue,
        duration: 700,
        useNativeDriver: Platform.OS !== "web",
      });
    const pulse = Animated.loop(Animated.sequence([step(1), step(0)]));
    pulse.start();
    return () => pulse.stop();
  }, [reducedMotion, shine]);

  return (
    <View
      style={{
        width,
        height,
        borderRadius: radius,
        overflow: "hidden",
        backgroundColor: colors.skeletonBase,
      }}
    >
      <Animated.View
        style={[StyleSheet.absoluteFill, { backgroundColor: colors.skeletonShine, opacity: shine }]}
      />
    </View>
  );
}

export interface CardSkeletonProps {
  rows?: number;
  stats?: boolean;
}

const STAT_WIDTHS: [DimensionValue, DimensionValue][] = [
  ["55%", "75%"],
  ["50%", "68%"],
  ["60%", "70%"],
];

export function CardSkeleton({ rows = 2, stats = false }: CardSkeletonProps) {
  return (
    <View role="status" aria-busy aria-label="Loading" style={styles.stack}>
      {stats && (
        <View style={styles.stats}>
          {STAT_WIDTHS.map(([label, value]) => (
            <View key={label as string} style={[styles.stack, styles.stat]}>
              <Skeleton height={10} width={label} />
              <Skeleton height={22} width={value} />
            </View>
          ))}
        </View>
      )}
      {Array.from({ length: rows }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton rows
        <View key={i} style={styles.row}>
          <Skeleton width={`${65 - (i % 3) * 10}%`} />
          <Skeleton height={18} width={52} radius={999} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 10 },
  stats: { flexDirection: "row", gap: 12 },
  stat: { flex: 1 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
});
