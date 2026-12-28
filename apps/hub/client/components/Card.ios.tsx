import { TriangleAlert } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import { mix } from "../lib/color";
import { metrics, useTheme } from "../theme";
import type { CardProps } from "./Card";
import { Icon } from "./Icon";
import { Text } from "./Text";

export function Card({ icon, title, titleBadge, action, error, tone, children }: CardProps) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: tone ? mix(colors[tone], colors.surface, 0.07) : colors.surface },
      ]}
    >
      <View style={styles.header}>
        <View style={styles.title}>
          <Icon icon={icon} size={17} color={tone ? colors[tone] : colors.accent} />
          <Text
            role="heading"
            aria-level={2}
            size={14}
            weight="600"
            numberOfLines={1}
            style={styles.titleText}
          >
            {title}
          </Text>
          {titleBadge}
        </View>
        {action}
      </View>
      {error ? (
        <View role="alert" style={[styles.error, { backgroundColor: colors.errSoft }]}>
          <Icon icon={TriangleAlert} size={13} color={colors.err} />
          <Text color="err" size={12} style={styles.errorText}>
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
    padding: 16,
    gap: 14,
    borderRadius: metrics.radius,
    borderCurve: "continuous",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    minHeight: 28,
  },
  title: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 },
  titleText: { flexShrink: 1 },
  error: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: metrics.controlRadius,
    borderCurve: "continuous",
  },
  errorText: { flexShrink: 1 },
});
