import { AlertCircle, CheckCircle2, X } from "lucide-react-native";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLayout } from "../hooks/useLayout";
import { metrics, useTheme } from "../theme";
import { Text } from "./Text";

export type ToastKind = "ok" | "err";
export type ShowToast = (kind: ToastKind, text: string) => void;

const TOAST_DURATION_MS = 4000;
const ToastContext = createContext<ShowToast>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  const { isWide } = useLayout();
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<{ kind: ToastKind; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const dismiss = useCallback(() => {
    clearTimeout(timer.current);
    setToast(null);
  }, []);

  const showToast = useCallback<ShowToast>((kind, text) => {
    clearTimeout(timer.current);
    setToast({ kind, text });
    timer.current = setTimeout(() => setToast(null), TOAST_DURATION_MS);
    // iOS has no live regions.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(text);
  }, []);

  const Icon = toast?.kind === "err" ? AlertCircle : CheckCircle2;
  const bottom = insets.bottom + (isWide ? 24 : metrics.tabBarHeight + 14);

  return (
    <ToastContext value={showToast}>
      {children}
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
            <Icon size={16} color={colors[toast.kind]} />
            <Text size={13.5} weight="500" style={styles.text}>
              {toast.text}
            </Text>
            <Pressable
              role="button"
              aria-label="Dismiss notification"
              hitSlop={10}
              onPress={dismiss}
              style={styles.close}
            >
              <X size={14} color={colors.muted} />
            </Pressable>
          </View>
        )}
      </View>
    </ToastContext>
  );
}

export function useToast(): ShowToast {
  return useContext(ToastContext);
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
