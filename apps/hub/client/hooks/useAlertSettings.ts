import { useCallback, useEffect, useRef, useState } from "react";
import type { AlertSettings } from "../../server/types.js";
import { alertsApi } from "../api";
import { useToast } from "../components/Toast";
import { errorMessage } from "../lib/format";

/** One person's phone alerts. A change shows at once and is saved right after. */
export function useAlertSettings() {
  const showToast = useToast();
  const [settings, setSettings] = useState<AlertSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(Promise.resolve());
  const unsaved = useRef(0);

  const load = useCallback(async () => {
    try {
      const next = await alertsApi.getSettings();
      if (unsaved.current === 0) setSettings(next);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load the settings"));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const change = useCallback(
    (id: string, enabled: boolean) => {
      setSettings(
        (current) =>
          current && {
            alerts: current.alerts.map((alert) =>
              alert.id === id ? { ...alert, enabled } : alert,
            ),
          },
      );
      unsaved.current += 1;
      // One after another, so an older change can never arrive last.
      saving.current = saving.current.then(async () => {
        try {
          await alertsApi.updateSettings({ [id]: enabled });
          unsaved.current -= 1;
        } catch (err) {
          unsaved.current -= 1;
          showToast("err", errorMessage(err, "Could not save. Try again."));
          await load();
        }
      });
    },
    [load, showToast],
  );

  return { settings, error, load, change };
}

/** Those that the hub itself raises for admins, unlike what somebody at home did. */
export const isProblemAlert = ({ id }: { id: string }): boolean => id.startsWith("problems/");
