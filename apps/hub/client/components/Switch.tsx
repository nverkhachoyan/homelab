import { useEffect, useRef } from "react";
import { Animated, Platform, Pressable, StyleSheet, View } from "react-native";
import { useLayout } from "../hooks/useLayout";
import { useReducedMotion } from "../hooks/useReducedMotion";
import { pressOnSpace } from "../lib/spaceKey";
import { metrics, useTheme } from "../theme";
import { Text } from "./Text";

export interface SwitchProps {
  label: string;
  hideLabel?: boolean;
  checked: boolean;
  disabled?: boolean;
  onChange(checked: boolean): void;
}

export function Switch({ label, hideLabel, checked, disabled = false, onChange }: SwitchProps) {
  const { colors } = useTheme();
  const { isWide } = useLayout();
  const reducedMotion = useReducedMotion();
  const position = useRef(new Animated.Value(checked ? 1 : 0)).current;

  useEffect(() => {
    const animation = Animated.timing(position, {
      toValue: checked ? 1 : 0,
      duration: reducedMotion ? 0 : 150,
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [checked, position, reducedMotion]);

  const toggle = () => {
    if (!disabled) onChange(!checked);
  };
  const size = isWide ? COMPACT : TOUCH;

  return (
    <Pressable
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={toggle}
      {...pressOnSpace(toggle)}
      style={[
        styles.row,
        {
          minHeight: isWide ? size.height : metrics.touchTarget,
          minWidth: isWide ? size.width : metrics.touchTarget,
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      {!hideLabel && (
        <Text size={13} style={styles.label}>
          {label}
        </Text>
      )}
      <View
        style={[
          styles.track,
          {
            width: size.width,
            height: size.height,
            padding: size.inset,
            backgroundColor: checked ? colors.accentStrong : colors.borderStrong,
          },
        ]}
      >
        <Animated.View
          style={[
            styles.thumb,
            {
              width: size.thumb,
              height: size.thumb,
              transform: [
                {
                  translateX: position.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, size.width - size.thumb - 2 * size.inset],
                  }),
                },
              ],
            },
          ]}
        />
      </View>
    </Pressable>
  );
}

const COMPACT = { width: 38, height: 22, thumb: 16, inset: 3 };
const TOUCH = { width: 46, height: 26, thumb: 22, inset: 2 };

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
  },
  label: { flexShrink: 1 },
  track: { flexShrink: 0, borderRadius: 999 },
  thumb: {
    borderRadius: 999,
    backgroundColor: "#ffffff",
    boxShadow: "0 1px 2px rgba(0, 0, 0, 0.3)",
  },
});
