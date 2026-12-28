import { type LucideIcon, TriangleAlert } from "lucide-react-native";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { mix } from "../lib/color";
import { metrics, useTheme } from "../theme";
import { Icon } from "./Icon";
import { Text } from "./Text";

export interface CardProps {
  icon: LucideIcon;
  title: string;
  titleBadge?: ReactNode;
  action?: ReactNode;
  error?: string | null;
  tone?: "warn" | "accent" | "err";
  children?: ReactNode;
}

export function Card({ icon, title, titleBadge, action, error, tone, children }: CardProps) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor:
            tone && tone !== "err" ? mix(colors[tone], colors.surface, 0.03) : colors.surface,
          borderColor: tone ? mix(colors[tone], colors.border, 0.38) : colors.border,
          boxShadow: colors.shadowCard,
        },
      ]}
    >
      <View style={styles.header}>
        <View style={styles.title}>
          <Icon icon={icon} size={17} color={colors.muted} />
          <Text role="heading" aria-level={2} weight="600" style={styles.titleText}>
            {title}
          </Text>
          {titleBadge}
        </View>
        {action}
      </View>
      {error ? (
        <View role="alert" style={[styles.error, { backgroundColor: colors.errSoft }]}>
          <Icon icon={TriangleAlert} size={13} color={colors.err} />
          <Text color="err" size={13} style={styles.errorText}>
            Could not update: {error}
          </Text>
        </View>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    minWidth: 0,
    borderWidth: 1,
    borderRadius: metrics.radius,
    paddingVertical: 16,
    paddingHorizontal: 18,
    gap: 14,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    minHeight: 28,
  },
  title: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 },
  titleText: { letterSpacing: -0.14, flexShrink: 1 },
  error: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: metrics.controlRadius,
  },
  errorText: { flexShrink: 1 },
});
