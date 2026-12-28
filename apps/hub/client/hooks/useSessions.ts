import { useEffect, useState } from "react";
import type { AuthSessionSummary } from "../../server/types.js";
import { authApi } from "../api";
import { useAuth } from "../auth/AuthProvider";
import { errorMessage } from "../lib/format";

export function useSessions(onError: (message: string | null) => void) {
  const { forgetSession } = useAuth();
  const [sessions, setSessions] = useState<AuthSessionSummary[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    authApi
      .listSessions()
      .then((res) => {
        if (active) setSessions(res.sessions);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setSessions([]);
        onError(errorMessage(err, "Could not load your devices"));
      });
    return () => {
      active = false;
    };
  }, [onError]);

  const revoke = async (session: AuthSessionSummary) => {
    setBusyId(session.id);
    onError(null);
    try {
      await authApi.revokeSession(session.id);
      if (session.current) {
        await forgetSession();
        return;
      }
      setSessions((prev) => prev?.filter(({ id }) => id !== session.id) ?? null);
    } catch (err) {
      onError(errorMessage(err, "Could not revoke session"));
    } finally {
      setBusyId(null);
    }
  };

  return { sessions, busyId, revoke };
}
