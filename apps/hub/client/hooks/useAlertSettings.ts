import { useCallback, useEffect, useRef, useState } from "react";
import type { AlertSettings } from "../../server/types.js";
import { alertsApi } from "../api";
import { useToast } from "../components/Toast";
import { activeSnoozes, snoozeKey, withoutSnooze } from "../lib/alerts";
import { errorMessage } from "../lib/format";
import { useInForeground } from "./useInForeground";
import { useNow } from "./useNow";

/**
 * One person's phone alerts. A change shows at once and is saved right after. They are read again
 * whenever the app comes back, as a notification's button may have snoozed one in the meantime.
 */
export function useAlertSettings() {
  const showToast = useToast();
  const [settings, setSettings] = useState<AlertSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(Promise.resolve());
  const unsaved = useRef(0);
  const latestLoad = useRef(0);
  const [unsnoozing, setUnsnoozing] = useState<ReadonlySet<string>>(new Set());
  const inForeground = useInForeground();
  // Lets a snooze drop off the screen when it runs out.
  const now = useNow(Boolean(settings?.snoozes?.length), 15_000);

  const load = useCallback(async () => {
    latestLoad.current += 1;
    const mine = latestLoad.current;
    try {
      const next = await alertsApi.getSettings();
      // An answer that was overtaken could bring back a snooze that has since ended.
      if (mine !== latestLoad.current) return;
      if (unsaved.current === 0) setSettings(next);
      setError(null);
    } catch (err) {
      if (mine === latestLoad.current) setError(errorMessage(err, "Could not load the settings"));
    }
  }, []);
  useEffect(() => {
    if (inForeground) void load();
  }, [inForeground, load]);

  const change = useCallback(
    (id: string, enabled: boolean) => {
      setSettings(
        (current) =>
          current && {
            ...current,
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

  const unsnooze = useCallback(
    async (alertId: string, scope?: string) => {
      const key = snoozeKey(alertId, scope);
      setUnsnoozing((current) => new Set(current).add(key));
      try {
        await alertsApi.unsnooze(alertId, scope);
        setSettings((current) => current && withoutSnooze(current, alertId, scope));
      } catch (err) {
        showToast("err", errorMessage(err, "Could not unsnooze. Try again."));
      }
      await load();
      setUnsnoozing((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    },
    [load, showToast],
  );

  const snoozesOf = (alertId: string) => (settings ? activeSnoozes(settings, alertId, now) : []);
  const isUnsnoozing = (alertId: string, scope?: string) =>
    unsnoozing.has(snoozeKey(alertId, scope));

  return { settings, error, load, change, snoozesOf, unsnooze, isUnsnoozing };
}

/** Those that the hub itself raises for admins, unlike what somebody at home did. */
export const isProblemAlert = ({ id }: { id: string }): boolean => id.startsWith("problems/");
