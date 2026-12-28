import { Pressable, StyleSheet, View } from "react-native";
import { useLayout } from "../hooks/useLayout";
import { pressOnSpace } from "../lib/spaceKey";
import { metrics, useTheme } from "../theme";
import { Text } from "./Text";

export interface ChipOption<T extends string | number> {
  value: T;
  label: string;
}

export interface ChipGroupProps<T extends string | number> {
  label: string;
  options: readonly ChipOption<T>[];
  value: T;
  disabled?: boolean;
  onChange(value: T): void;
}

export function ChipGroup<T extends string | number>({
  label,
  options,
  value,
  disabled = false,
  onChange,
}: ChipGroupProps<T>) {
  const { colors } = useTheme();
  const { isWide } = useLayout();
  return (
    <View
      role="radiogroup"
      aria-label={label}
      style={[styles.group, { opacity: disabled ? 0.5 : 1 }]}
    >
      {options.map((option) => {
        const selected = option.value === value;
        const select = () => {
          if (!disabled && !selected) onChange(option.value);
        };
        return (
          <Pressable
            key={option.value}
            role="radio"
            aria-checked={selected}
            aria-disabled={disabled}
            disabled={disabled}
            onPress={select}
            {...pressOnSpace(select)}
            style={[
              styles.chip,
              {
                minHeight: isWide ? 30 : metrics.touchTarget,
                minWidth: isWide ? 36 : metrics.touchTarget,
                backgroundColor: selected ? colors.accentSoft : "transparent",
                borderColor: selected ? colors.accent : colors.border,
              },
            ]}
          >
            <Text color={selected ? "accent" : "muted"} size={13} weight="500" numberOfLines={1}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
    borderWidth: 1,
    borderRadius: 999,
  },
});
