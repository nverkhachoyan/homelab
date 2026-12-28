import { Switch as NativeSwitch, StyleSheet, View } from "react-native";
import { metrics } from "../theme";
import type { SwitchProps } from "./Switch";
import { Text } from "./Text";

export function Switch({ label, hideLabel, checked, disabled = false, onChange }: SwitchProps) {
  const control = (
    <NativeSwitch
      value={checked}
      disabled={disabled}
      accessibilityLabel={label}
      onValueChange={onChange}
      style={styles.control}
    />
  );
  if (hideLabel) return control;
  return (
    <View style={styles.row}>
      <Text size={13.5} style={styles.label}>
        {label}
      </Text>
      {control}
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
  control: { alignSelf: "center" },
});
