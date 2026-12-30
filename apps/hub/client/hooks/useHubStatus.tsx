import { createContext, type ReactNode, useContext, useEffect, useMemo } from "react";
import { hubApi } from "../api";
import { useAuth } from "../auth/AuthProvider";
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

export function HubStatusProvider({ children }: { children: ReactNode }) {
  const { verify } = useAuth();
  const {
    data: status,
    error,
    loading: refreshing,
  } = usePolling(hubApi.getStatus, REFRESH_MS, { topic: "status" });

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
      <HubContext value={status}>{children}</HubContext>
    </HubConnectionContext>
  );
}
