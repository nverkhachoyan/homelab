import { useState } from "react";
import { StyleSheet, TextInput, type TextInputProps } from "react-native";
import { useLayout } from "../hooks/useLayout";
import { metrics, useTheme } from "../theme";

export interface TextFieldProps extends Omit<TextInputProps, "editable" | "multiline"> {
  label: string;
  disabled?: boolean;
  invalid?: boolean;
}

export function TextField({
  label,
  disabled = false,
  invalid = false,
  style,
  onFocus,
  onBlur,
  ...props
}: TextFieldProps) {
  const { colors } = useTheme();
  const { isWide } = useLayout();
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      {...props}
      aria-label={label}
      placeholderTextColor={colors.muted}
      editable={!disabled}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      style={[
        styles.input,
        {
          height: isWide ? 36 : metrics.touchTarget,
          // iOS browsers zoom in on fields with text smaller than 16px.
          fontSize: isWide ? 13 : 16,
          color: colors.text,
          backgroundColor: colors.bg,
          borderColor: invalid ? colors.err : focused ? colors.accent : colors.border,
          opacity: disabled ? 0.5 : 1,
        },
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  input: {
    minWidth: 0,
    paddingVertical: 0,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: metrics.controlRadius,
    // Chrome ignores the width of its default "auto" outline.
    outlineStyle: "solid",
    outlineWidth: 0,
  },
});
