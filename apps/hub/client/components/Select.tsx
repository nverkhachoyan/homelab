import { StyleSheet, View } from "react-native";
import { ChipGroup, type ChipGroupProps } from "./ChipGroup";
import { Text } from "./Text";

export type SelectProps<T extends string | number> = ChipGroupProps<T>;

export function Select<T extends string | number>(props: SelectProps<T>) {
  return (
    <View style={styles.field}>
      <Text color="muted" size={12}>
        {props.label}
      </Text>
      <ChipGroup {...props} />
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
});
