import { Host, Picker, Text } from "@expo/ui/swift-ui";
import { accessibilityLabel, disabled, pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { haptics } from "../lib/haptics";
import type { SegmentedControlProps } from "./SegmentedControl";

export function SegmentedControl<T extends string | number>({
  options,
  value,
  label = "",
  disabled: isDisabled = false,
  onChange,
}: SegmentedControlProps<T>) {
  return (
    <Host matchContents={{ vertical: true }} ignoreSafeArea="all">
      <Picker<T>
        label={label}
        selection={value ?? undefined}
        onSelectionChange={(next) => {
          if (next === value) return;
          haptics.selection();
          onChange(next);
        }}
        modifiers={[pickerStyle("segmented"), accessibilityLabel(label), disabled(isDisabled)]}
      >
        {options.map((option) => (
          <Text key={option.value} modifiers={[tag(option.value)]}>
            {option.label}
          </Text>
        ))}
      </Picker>
    </Host>
  );
}
