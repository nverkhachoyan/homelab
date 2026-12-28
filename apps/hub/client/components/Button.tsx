import type { LucideIcon } from "lucide-react-native";
import { ActivityIndicator, Pressable, StyleSheet } from "react-native";
import { useHover } from "../hooks/useHover";
import { useLayout } from "../hooks/useLayout";
import { withAlpha } from "../lib/color";
import { metrics, type ThemeColors, useTheme } from "../theme";
import { Icon } from "./Icon";
import { Spin } from "./Spin";
import { Text } from "./Text";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md";

interface ButtonBaseProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  spinning?: boolean;
  disabled?: boolean;
  selected?: boolean;
  role?: "button" | "link";
  onPress?(): void;
}

export type ButtonProps = ButtonBaseProps &
  (
    | { children: string; icon?: LucideIcon; label?: string }
    | { children?: undefined; icon: LucideIcon; label: string }
  );

function variantStyle(variant: ButtonVariant, active: boolean, colors: ThemeColors) {
  switch (variant) {
    case "primary":
      return {
        color: "#ffffff",
        borderColor: "transparent",
        backgroundColor: active ? colors.accentHover : colors.accentStrong,
      };
    case "danger":
      return {
        color: colors.err,
        borderColor: withAlpha(colors.err, 0.45),
        backgroundColor: active ? colors.errSoft : "transparent",
      };
    case "ghost":
      return {
        color: active ? colors.text : colors.muted,
        borderColor: "transparent",
        backgroundColor: active ? colors.surface2 : "transparent",
      };
    case "secondary":
      return {
        color: colors.text,
        borderColor: colors.borderStrong,
        backgroundColor: active ? colors.surface2 : "transparent",
      };
  }
}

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
  const { isWide } = useLayout();
  const { hovered, hoverProps } = useHover();
  const inactive = disabled || loading;
  const height = isWide ? HEIGHTS.wide[size] : HEIGHTS.phone[size];
  const iconSize = size === "sm" ? 14 : 16;

  return (
    <Pressable
      {...hoverProps}
      role={role}
      accessibilityState={{ selected }}
      aria-pressed={selected}
      aria-label={label}
      aria-busy={loading}
      aria-disabled={inactive}
      disabled={inactive}
      hitSlop={Math.max(0, (metrics.touchTarget - height) / 2)}
      onPress={onPress}
      style={({ pressed }) => {
        const { backgroundColor, borderColor } = variantStyle(variant, hovered || pressed, colors);
        return [
          styles.button,
          {
            backgroundColor: selected ? colors.accentSoft : backgroundColor,
            borderColor: selected ? colors.accent : borderColor,
            minHeight: height,
            minWidth: height,
            paddingHorizontal: children ? 12 : 0,
            opacity: inactive ? 0.5 : 1,
          },
        ];
      }}
    >
      {({ pressed }) => {
        const color = selected
          ? colors.accent
          : variantStyle(variant, hovered || pressed, colors).color;
        return (
          <>
            {loading ? (
              <ActivityIndicator size={iconSize} color={color} />
            ) : (
              icon && (
                <Spin active={spinning}>
                  <Icon icon={icon} size={iconSize} color={color} />
                </Spin>
              )
            )}
            {children && (
              <Text size={size === "sm" ? 12 : 13} weight="500" numberOfLines={1} style={{ color }}>
                {children}
              </Text>
            )}
          </>
        );
      }}
    </Pressable>
  );
}

const HEIGHTS = {
  wide: { sm: 28, md: 32 },
  phone: { sm: 36, md: metrics.touchTarget },
};

const styles = StyleSheet.create({
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: metrics.controlRadius,
  },
});
