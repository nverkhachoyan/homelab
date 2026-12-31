import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { alertsApi, hubApi } from "../api";
import { useAuth } from "../auth/AuthProvider";
import { useToast } from "../components/Toast";
import { errorMessage } from "../lib/format";
import { withoutAlerts } from "../lib/home";
import { sourceFor } from "../lib/pollSource";
import { HubContext } from "./useHub";
import { usePolling } from "./usePolling";

const REFRESH_MS = 15_000;

export interface HubConnection {
  error: string | null;
  refreshing: boolean;
  /** When the hub last answered, if it does not any more. */
  lostSince: number | null;
}

const HubConnectionContext = createContext<HubConnection>({
  error: null,
  refreshing: false,
  lostSince: null,
});

export function useHubConnection(): HubConnection {
  return useContext(HubConnectionContext);
}

/** Whether the hub answers. Nothing can be changed while it does not. */
export function useIsConnected(): boolean {
  return useHubConnection().error === null;
}

const DismissContext = createContext<(id: string) => void>(() => {});

/** Dismisses an alert for this person, on all of their devices. */
export function useDismissAlert(): (id: string) => void {
  return useContext(DismissContext);
}

export function HubStatusProvider({ children }: { children: ReactNode }) {
  const { verify } = useAuth();
  const {
    data: status,
    error,
    loading: refreshing,
    setData,
  } = usePolling(hubApi.getStatus, REFRESH_MS, { topic: "status" });

  const showToast = useToast();
  /** Hidden here, as answers still include them until the hub has saved it. */
  const [dismissing, setDismissing] = useState<ReadonlySet<string>>(() => new Set());
  const dismiss = useCallback(
    async (id: string) => {
      setDismissing((ids) => new Set(ids).add(id));
      try {
        await alertsApi.dismiss(id);
        setData((current) => current && withoutAlerts(current, new Set([id])));
      } catch (err) {
        showToast("err", errorMessage(err, "Could not dismiss it. Try again."));
      }
      setDismissing((ids) => new Set([...ids].filter((other) => other !== id)));
    },
    [setData, showToast],
  );
  const shown = useMemo(() => status && withoutAlerts(status, dismissing), [status, dismissing]);

  // The session may have been revoked from another device.
  useEffect(() => {
    if (error === "unauthorized" && !refreshing) void verify();
  }, [error, refreshing, verify]);

  const lostSince = (error && sourceFor(hubApi.getStatus).loadedAt) || null;
  const connection = useMemo(
    () => ({ error, refreshing, lostSince }),
    [error, refreshing, lostSince],
  );
  return (
    <HubConnectionContext value={connection}>
      <DismissContext value={dismiss}>
        <HubContext value={shown}>{children}</HubContext>
      </DismissContext>
    </HubConnectionContext>
  );
}
