import { AlertCircle, CheckCircle2 } from "lucide-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, { Easing, FadeInUp, FadeOutUp, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";
import { useTheme } from "../theme";
import { Icon } from "./Icon";
import { Text } from "./Text";
import type { ToastViewProps } from "./ToastView";

const entering = FadeInUp.duration(260)
  .easing(Easing.bezier(0.23, 1, 0.32, 1))
  .reduceMotion(ReduceMotion.System);
const exiting = FadeOutUp.duration(180).reduceMotion(ReduceMotion.System);

/** An overlay window, as toasts also have to show above sheets. */
export function ToastView({ toast, onDismiss }: ToastViewProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <FullWindowOverlay>
      <View style={[styles.region, { paddingTop: insets.top + 4 }]}>
        {toast && (
          <Animated.View key={toast.text} entering={entering} exiting={exiting}>
            <Pressable
              role="status"
              accessibilityHint="Dismisses the message"
              onPress={onDismiss}
              style={[
                styles.toast,
                { backgroundColor: colors.surface, boxShadow: colors.shadowFloat },
              ]}
            >
              <Icon
                icon={toast.kind === "err" ? AlertCircle : CheckCircle2}
                size={18}
                color={colors[toast.kind]}
              />
              <Text size={13} weight="600" style={styles.text}>
                {toast.text}
              </Text>
            </Pressable>
          </Animated.View>
        )}
      </View>
    </FullWindowOverlay>
  );
}

const styles = StyleSheet.create({
  region: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    paddingHorizontal: 20,
    pointerEvents: "box-none",
  },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: 24,
    borderCurve: "continuous",
  },
  text: { flexShrink: 1 },
});
