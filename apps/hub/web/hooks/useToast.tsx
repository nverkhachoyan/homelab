import { AlertCircle, CheckCircle2, X } from "lucide-react";
import { createContext, type ReactNode, useCallback, useContext, useRef, useState } from "react";

type ToastKind = "ok" | "err";
type ShowToast = (kind: ToastKind, text: string) => void;

const TOAST_DURATION_MS = 4000;
const ToastContext = createContext<ShowToast>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ id: number; kind: ToastKind; text: string } | null>(null);
  const timer = useRef<number>(undefined);
  const seq = useRef(0);

  const dismiss = useCallback(() => {
    window.clearTimeout(timer.current);
    setToast(null);
  }, []);

  const showToast = useCallback<ShowToast>((kind, text) => {
    window.clearTimeout(timer.current);
    seq.current += 1;
    setToast({ id: seq.current, kind, text });
    timer.current = window.setTimeout(() => setToast(null), TOAST_DURATION_MS);
  }, []);

  return (
    <ToastContext value={showToast}>
      {children}
      {toast && (
        <div key={toast.id} className={`toast ${toast.kind}`} role="status">
          {toast.kind === "ok" ? (
            <CheckCircle2 size={16} className="toast-icon" />
          ) : (
            <AlertCircle size={16} className="toast-icon" />
          )}
          <span>{toast.text}</span>
          <button
            type="button"
            className="toast-close"
            onClick={dismiss}
            aria-label="Dismiss notification"
          >
            <X size={14} />
          </button>
        </div>
      )}
    </ToastContext>
  );
}

export function useToast(): ShowToast {
  return useContext(ToastContext);
}
