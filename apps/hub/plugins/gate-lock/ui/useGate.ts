import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  errorMessage,
  formatTime,
  formatTimeAgo,
  haptics,
  type Polled,
  useCanControl,
  useHub,
  useInForeground,
  useIsActive,
  useIsConnected,
  useNow,
  usePolling,
} from "../../../client/sdk";
import type { LockAction, LockStatus } from "../types.js";
import { getStatus, lock, PLUGIN_ID, refresh, unlock } from "./api";
import { describeGate, type GateView, needsCheck, pollInterval, withSent } from "./describe";

const COMMANDS = { lock, unlock, refresh };
const TICK_MS = 5_000;
const FAILURE_MS = 20_000;

export interface Gate {
  status: LockStatus | null;
  error: string | null;
  view: GateView | null;
  /** Why the last command did nothing. */
  failure: string | null;
  run(action: LockAction): void;
}

export function useGate(): Gate {
  const [intervalMs, setIntervalMs] = useState(() => pollInterval(null, 0));
  const polled = usePolling(getStatus, intervalMs, { topic: "gate-lock" });
  const canControl = useCanControl(PLUGIN_ID);
  const userName = useHub().user?.name;
  const active = useIsActive();
  const now = useNow(active, TICK_MS);
  const { sent, failure, run } = useCommands(polled, userName);
  const { data, error } = polled;
  const status = data && withSent(data, sent);
  const isConnected = useIsConnected();

  const wanted = pollInterval(status, now);
  useEffect(() => setIntervalMs(wanted), [wanted]);
  useCheckOnOpen(polled, canControl, run);

  const view =
    status &&
    describeGate(status, {
      now: Math.max(now, Date.now() - TICK_MS),
      connected: isConnected && !error,
      canControl,
      userName,
      timeAgo: formatTimeAgo,
      clockTime: formatTime,
    });
  return { status, error, view, failure, run };
}

function useCommands({ setData, refresh: reload }: Polled<LockStatus>, userName?: string) {
  const [failure, setFailure] = useState<string | null>(null);
  /** The commands without an answer yet. */
  const [sent, setSent] = useState<LockAction[]>([]);

  useEffect(() => {
    if (!failure) return;
    const timer = setTimeout(() => setFailure(null), FAILURE_MS);
    return () => clearTimeout(timer);
  }, [failure]);

  const send = useCallback(
    async (action: LockAction) => {
      setFailure(null);
      setSent((actions) => [...actions, action]);
      try {
        setData(await COMMANDS[action]());
        if (action !== "refresh") haptics.success();
      } catch (err) {
        const isAnswered = err instanceof ApiError;
        if (action !== "refresh") haptics.error();
        // Without an answer from the hub, nobody knows whether it passed the command on. With one,
        // it still counts as running until the hub says how the lock is now.
        if (action !== "refresh" && !isAnswered) {
          const unconfirmed = { action, by: userName ?? null, at: new Date().toISOString() };
          setData((status) => status && { ...status, running: null, locked: null, unconfirmed });
        }
        const status = await reload();
        const isSettled = status && !status.unconfirmed && !isMoving(status);
        if (action === "refresh" || !isSettled) return;
        setFailure(
          isAnswered
            ? errorMessage(err, "Nothing was sent to the lock")
            : "That may not have reached the hub",
        );
      } finally {
        setSent((actions) => actions.filter((_, index) => index !== actions.indexOf(action)));
      }
    },
    [setData, reload, userName],
  );

  const run = useCallback((action: LockAction) => void send(action), [send]);
  return { sent, failure, run };
}

const isMoving = ({ running }: LockStatus) => running === "lock" || running === "unlock";

/** Opening the page asks the lock how it is, unless somebody just did. */
function useCheckOnOpen(
  { refresh: reload }: Polled<LockStatus>,
  canControl: boolean,
  run: Gate["run"],
) {
  const isActive = useIsActive();
  const inForeground = useInForeground();
  const isOpen = isActive && inForeground && canControl;
  const wasOpen = useRef(false);
  useEffect(() => {
    const opened = isOpen && !wasOpen.current;
    wasOpen.current = isOpen;
    if (!opened) return;
    void reload().then((status) => {
      if (wasOpen.current && status && needsCheck(status, Date.now())) run("refresh");
    });
  }, [isOpen, reload, run]);
}
