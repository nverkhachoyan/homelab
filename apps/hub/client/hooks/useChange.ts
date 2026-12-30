import { useCallback, useEffect, useRef, useState } from "react";
import { haptics } from "../lib/haptics";

const FAILURE_MS = 20_000;

export interface Change {
  busy: boolean;
  /** What did not work, to be said where it was tapped. Gone after a while or with the next try. */
  failure: string | null;
  run(change: () => Promise<unknown>, failureText: string): void;
}

/** Runs one change at a time for a control that shows its own outcome. */
export function useChange(): Change {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const isRunning = useRef(false);

  useEffect(() => {
    if (!failure) return;
    const timer = setTimeout(() => setFailure(null), FAILURE_MS);
    return () => clearTimeout(timer);
  }, [failure]);

  const run = useCallback((change: () => Promise<unknown>, failureText: string) => {
    if (isRunning.current) return;
    isRunning.current = true;
    setBusy(true);
    setFailure(null);
    change()
      .catch(() => {
        haptics.error();
        setFailure(failureText);
      })
      .finally(() => {
        isRunning.current = false;
        setBusy(false);
      });
  }, []);
  return { busy, failure, run };
}
