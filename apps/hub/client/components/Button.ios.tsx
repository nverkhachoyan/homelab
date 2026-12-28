import { ActivityIndicator, Pressable, StyleSheet } from "react-native";
import { metrics, type ThemeColors, useTheme } from "../theme";
import type { ButtonProps, ButtonVariant } from "./Button";
import { Icon } from "./Icon";
import { Spin } from "./Spin";
import { Text } from "./Text";

function variantColors(variant: ButtonVariant, colors: ThemeColors) {
  switch (variant) {
    case "primary":
      return { color: "#ffffff", backgroundColor: colors.accentStrong };
    case "danger":
      return { color: colors.err, backgroundColor: colors.errSoft };
    case "ghost":
      return { color: colors.accent, backgroundColor: "transparent" };
    case "secondary":
      return { color: colors.accent, backgroundColor: colors.surface2 };
  }
}

const HEIGHTS = { sm: 32, md: 40 };

export function Button({
  variant = "secondary",
  size = "md",
  icon,
  label,
  loading = false,
  spinning = false,
  disabled = false,
  selected,
  role = "button",
  onPress,
  children,
}: ButtonProps) {
  const { colors } = useTheme();
  const inactive = disabled || loading;
  const height = HEIGHTS[size];
  const iconSize = size === "sm" ? 13 : 16;
  const { color, backgroundColor } = selected
    ? { color: "#ffffff", backgroundColor: colors.accentStrong }
    : variantColors(variant, colors);

  return (
    <Pressable
      role={role}
      accessibilityState={{ selected }}
      aria-label={label}
      aria-busy={loading}
      aria-disabled={inactive}
      disabled={inactive}
      hitSlop={(metrics.touchTarget - height) / 2}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor,
          minHeight: height,
          minWidth: height,
          paddingHorizontal: children ? (size === "sm" ? 12 : 16) : 0,
          opacity: inactive ? 0.4 : pressed ? 0.55 : 1,
        },
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={color} />
      ) : (
        icon && (
          <Spin active={spinning}>
            <Icon icon={icon} size={iconSize} color={color} />
          </Spin>
        )
      )}
      {children && (
        <Text size={size === "sm" ? 12 : 13} weight="600" numberOfLines={1} style={{ color }}>
          {children}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: 999,
  },
});
