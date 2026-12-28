import { Host, Text as NativeText, Picker } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  disabled as disabledModifier,
  fixedSize,
  pickerStyle,
  tag,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { StyleSheet, View } from "react-native";
import { haptics } from "../lib/haptics";
import { metrics, useTheme } from "../theme";
import type { SelectProps } from "./Select";
import { Text } from "./Text";

export function Select<T extends string | number>({
  label,
  options,
  value,
  disabled = false,
  onChange,
}: SelectProps<T>) {
  const { colors } = useTheme();
  return (
    <View style={styles.row}>
      <Text size={13.5} style={styles.label}>
        {label}
      </Text>
      <Host matchContents ignoreSafeArea="all" style={styles.picker}>
        <Picker<T>
          label={label}
          selection={value}
          onSelectionChange={(next) => {
            if (next === value) return;
            haptics.selection();
            onChange(next);
          }}
          modifiers={[
            pickerStyle("menu"),
            fixedSize(),
            tint(colors.muted),
            accessibilityLabel(label),
            disabledModifier(disabled),
          ]}
        >
          {options.map((option) => (
            <NativeText key={option.value} modifiers={[tag(option.value)]}>
              {option.label}
            </NativeText>
          ))}
        </Picker>
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    minHeight: metrics.touchTarget,
  },
  label: { flexShrink: 1 },
  picker: { marginRight: -12 },
});
