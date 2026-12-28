import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { AccessibilityInfo, Platform } from "react-native";
import { haptics } from "../lib/haptics";
import { type Toast, ToastView } from "./ToastView";

export type { ToastKind } from "./ToastView";
export type ShowToast = (kind: Toast["kind"], text: string) => void;

const TOAST_DURATION_MS = 4000;
const ToastContext = createContext<ShowToast>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const dismiss = useCallback(() => {
    clearTimeout(timer.current);
    setToast(null);
  }, []);

  const showToast = useCallback<ShowToast>((kind, text) => {
    clearTimeout(timer.current);
    setToast({ kind, text });
    if (kind === "ok") haptics.success();
    else haptics.error();
    timer.current = setTimeout(() => setToast(null), TOAST_DURATION_MS);
    // iOS has no live regions.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(text);
  }, []);

  return (
    <ToastContext value={showToast}>
      {children}
      <ToastView toast={toast} onDismiss={dismiss} />
    </ToastContext>
  );
}

export function useToast(): ShowToast {
  return useContext(ToastContext);
}
