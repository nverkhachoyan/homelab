import { AlertCircle, CheckCircle2, X } from "lucide-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLayout } from "../hooks/useLayout";
import { metrics, useTheme } from "../theme";
import { Icon } from "./Icon";
import { Text } from "./Text";

export type ToastKind = "ok" | "err";

export interface Toast {
  kind: ToastKind;
  text: string;
}

export interface ToastViewProps {
  toast: Toast | null;
  onDismiss(): void;
}

export function ToastView({ toast, onDismiss }: ToastViewProps) {
  const { colors } = useTheme();
  const { isWide } = useLayout();
  const insets = useSafeAreaInsets();
  const bottom = insets.bottom + (isWide ? 24 : metrics.tabBarHeight + 14);

  return (
    <View aria-live="polite" style={[styles.region, { bottom }]}>
      {toast && (
        <View
          role="status"
          style={[
            styles.toast,
            {
              backgroundColor: colors.surface,
              borderColor: colors.borderStrong,
              boxShadow: colors.shadowFloat,
            },
          ]}
        >
          <Icon
            icon={toast.kind === "err" ? AlertCircle : CheckCircle2}
            size={16}
            color={colors[toast.kind]}
          />
          <Text size={13.5} weight="500" style={styles.text}>
            {toast.text}
          </Text>
          <Pressable
            role="button"
            aria-label="Dismiss notification"
            hitSlop={10}
            onPress={onDismiss}
            style={styles.close}
          >
            <Icon icon={X} size={14} color={colors.muted} />
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  region: {
    position: "absolute",
    left: 16,
    right: 16,
    zIndex: 20,
    alignItems: "center",
    pointerEvents: "box-none",
  },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    maxWidth: 560,
    paddingVertical: 10,
    paddingLeft: 14,
    paddingRight: 12,
    borderWidth: 1,
    borderRadius: metrics.radius,
  },
  text: { flexShrink: 1 },
  close: { width: 24, height: 24, alignItems: "center", justifyContent: "center" },
});
