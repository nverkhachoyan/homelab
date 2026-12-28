import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { haptics } from "../lib/haptics";
import { useTheme } from "../theme";
import type { ChipGroupProps } from "./ChipGroup";
import { SegmentedControl } from "./SegmentedControl";
import { Text } from "./Text";

const MAX_SEGMENTS = 5;
const MAX_SEGMENT_CHARACTERS = 34;

export function ChipGroup<T extends string | number>(props: ChipGroupProps<T>) {
  const { colors } = useTheme();
  const { label, options, value, disabled = false, onChange } = props;
  const characters = options.reduce((total, option) => total + option.label.length, 0);
  if (options.length <= MAX_SEGMENTS && characters <= MAX_SEGMENT_CHARACTERS) {
    return <SegmentedControl {...props} />;
  }

  return (
    <View style={{ opacity: disabled ? 0.5 : 1 }}>
      <ScrollView
        horizontal
        role="radiogroup"
        aria-label={label}
        showsHorizontalScrollIndicator={false}
        style={styles.bleed}
        contentContainerStyle={styles.chips}
      >
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <Pressable
              key={option.value}
              role="radio"
              aria-checked={selected}
              aria-disabled={disabled}
              disabled={disabled}
              hitSlop={6}
              onPress={() => {
                if (selected) return;
                haptics.selection();
                onChange(option.value);
              }}
              style={({ pressed }) => [
                styles.chip,
                {
                  backgroundColor: selected ? colors.accentStrong : colors.surface2,
                  opacity: pressed ? 0.6 : 1,
                },
              ]}
            >
              <Text size={13} weight="500" style={selected && styles.selected}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  bleed: { marginHorizontal: -16 },
  chips: { gap: 8, paddingHorizontal: 16 },
  chip: { justifyContent: "center", height: 34, paddingHorizontal: 14, borderRadius: 999 },
  selected: { color: "#ffffff" },
});
