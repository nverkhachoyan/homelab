import type { LucideIcon } from "lucide-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import { useLayout } from "../hooks/useLayout";
import { pressOnSpace } from "../lib/spaceKey";
import { metrics, useTheme } from "../theme";
import { Icon } from "./Icon";
import { Text } from "./Text";

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
  icon?: LucideIcon;
}

export interface SegmentedControlProps<T extends string | number> {
  options: readonly SegmentedOption<T>[];
  value: T | null;
  label?: string;
  disabled?: boolean;
  onChange(value: T): void;
}

export function SegmentedControl<T extends string | number>({
  options,
  value,
  label,
  disabled = false,
  onChange,
}: SegmentedControlProps<T>) {
  const { colors } = useTheme();
  const { isWide } = useLayout();
  return (
    <View
      role="radiogroup"
      aria-label={label}
      style={[
        styles.group,
        {
          backgroundColor: colors.surface2,
          borderColor: colors.border,
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      {options.map(({ value: option, label: text, icon }) => {
        const selected = option === value;
        const select = () => {
          if (!disabled && !selected) onChange(option);
        };
        return (
          <Pressable
            key={option}
            role="radio"
            aria-checked={selected}
            aria-disabled={disabled}
            disabled={disabled}
            onPress={select}
            {...pressOnSpace(select)}
            style={[
              styles.option,
              { minHeight: isWide ? 30 : metrics.touchTarget },
              selected && { backgroundColor: colors.accentStrong },
            ]}
          >
            {icon && <Icon icon={icon} size={14} color={selected ? "#ffffff" : colors.muted} />}
            <Text
              color="muted"
              size={13}
              weight="500"
              numberOfLines={1}
              style={selected && styles.selectedText}
            >
              {text}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  group: {
    flexDirection: "row",
    padding: 3,
    borderWidth: 1,
    borderRadius: metrics.controlRadius,
  },
  option: {
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minWidth: 44,
    paddingHorizontal: 12,
    borderRadius: 5,
  },
  selectedText: { color: "#ffffff" },
});
