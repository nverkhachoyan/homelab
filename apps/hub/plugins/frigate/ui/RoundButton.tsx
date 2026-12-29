import type { LucideIcon } from "lucide-react-native";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Icon, Text, useTheme } from "../../../client/sdk";

interface RoundButtonProps {
  icon: LucideIcon;
  /** A number inside of the icon, which Apple's own icons already have. */
  mark?: string;
  label: string;
  /** Shown below the button. */
  caption?: string;
  size?: number;
  tone?: "plain" | "accent" | "danger";
  /** For buttons that lie on the picture, whatever the theme is. */
  onPicture?: boolean;
  /** Marks a button that switches something on and off. */
  pressed?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onPress(): void;
}

export function RoundButton({
  icon,
  mark,
  label,
  caption,
  size = 44,
  tone = "plain",
  onPicture = false,
  pressed: on,
  busy = false,
  disabled = false,
  onPress,
}: RoundButtonProps) {
  const { colors } = useTheme();
  const { width, height } = useWindowDimensions();
  // Sideways the caption would lie on the picture, where it is hard to read.
  const showsCaption = caption && !(onPicture && width > height);
  const hasMark = mark !== undefined && Platform.OS !== "ios";
  const plain = onPicture
    ? { color: "#ffffff", backgroundColor: "rgba(72, 72, 78, 0.72)" }
    : { color: colors.text, backgroundColor: colors.surface2 };
  const { color, backgroundColor } =
    tone === "danger"
      ? { color: "#ffffff", backgroundColor: "#e5383b" }
      : tone === "accent"
        ? { color: "#ffffff", backgroundColor: colors.accentStrong }
        : plain;
  return (
    <Pressable
      role="button"
      aria-label={label}
      aria-pressed={on}
      accessibilityState={{ selected: on, disabled, busy }}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [styles.button, { opacity: disabled ? 0.35 : pressed ? 0.6 : 1 }]}
    >
      <View
        style={[
          styles.circle,
          { width: size, height: size, borderRadius: size / 2, backgroundColor },
        ]}
      >
        {busy ? (
          <ActivityIndicator size="small" color={color} />
        ) : (
          <Icon icon={icon} size={Math.round(size * (hasMark ? 0.54 : 0.42))} color={color} />
        )}
        {hasMark && (
          <Text size={9} weight="700" allowFontScaling={false} style={[styles.mark, { color }]}>
            {mark}
          </Text>
        )}
      </View>
      {showsCaption && (
        <Text
          size={11.5}
          weight="500"
          numberOfLines={1}
          maxFontSizeMultiplier={1.35}
          color="textSecondary"
          style={onPicture && styles.onPicture}
        >
          {caption}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { alignItems: "center", gap: 6 },
  circle: { alignItems: "center", justifyContent: "center" },
  // Lower than the middle, as the arrow's head takes up room at the top.
  mark: { position: "absolute", paddingTop: 1 },
  onPicture: { color: "#ffffff" },
});
