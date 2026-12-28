import { createContext, type ReactNode, useContext, useEffect, useMemo } from "react";
import { hubApi } from "../api";
import { useAuth } from "../auth/AuthProvider";
import { HubContext } from "./useHub";
import { usePolling } from "./usePolling";

const REFRESH_MS = 15_000;

export interface HubConnection {
  error: string | null;
  refreshing: boolean;
}

const HubConnectionContext = createContext<HubConnection>({ error: null, refreshing: false });

export function useHubConnection(): HubConnection {
  return useContext(HubConnectionContext);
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

  const connection = useMemo(() => ({ error, refreshing }), [error, refreshing]);
  return (
    <HubConnectionContext value={connection}>
      <HubContext value={status}>{children}</HubContext>
    </HubConnectionContext>
  );
}
