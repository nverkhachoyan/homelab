import { useCallback, useEffect, useRef, useState } from "react";
import { haptics } from "../lib/haptics";

const FAILURE_MS = 20_000;

export interface Wanted<T> {
  /** What was asked for, or else how it is. */
  value: T | null;
  /** Whether the hub has yet to confirm what was asked for. */
  pending: boolean;
  /** What did not go through. Gone after a while or with the next try. */
  failed: T | null;
  want(value: T, delayMs?: number): void;
  retry(): void;
  /** Drops what was asked for, because something else has replaced it. */
  forget(): void;
  /** The value right now, which quick taps need before the screen has caught up. */
  current(): T | null;
}

/** Shows what was asked for until the hub has answered, instead of going back to how it was. */
export function useWanted<T>(actual: T | null, send: (value: T) => Promise<unknown>): Wanted<T> {
  const [wanted, setWanted] = useState<{ value: T } | null>(null);
  const [failed, setFailed] = useState<{ value: T } | null>(null);
  const latest = useRef<{ value: T } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  }, [send]);

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const request = latest.current;
    if (!request) return;
    let isDone = true;
    try {
      await sendRef.current(request.value);
    } catch {
      isDone = false;
    }
    // Something else may have been asked for in the meantime, and then only that counts.
    if (latest.current !== request) return;
    latest.current = null;
    setWanted(null);
    if (isDone) return;
    haptics.error();
    setFailed(request);
  }, []);

  const want = (value: T, delayMs = 0) => {
    const request = { value };
    latest.current = request;
    setWanted(request);
    setFailed(null);
    clearTimeout(timer.current);
    timer.current = undefined;
    if (delayMs > 0) timer.current = setTimeout(() => void flush(), delayMs);
    else void flush();
  };

  // Leaving the page right after a tap still counts.
  useEffect(
    () => () => {
      if (timer.current !== undefined) void flush();
    },
    [flush],
  );
  useEffect(() => {
    if (!failed) return;
    const expiry = setTimeout(() => setFailed(null), FAILURE_MS);
    return () => clearTimeout(expiry);
  }, [failed]);

  return {
    value: wanted ? wanted.value : actual,
    pending: wanted !== null,
    failed: failed ? failed.value : null,
    want,
    retry() {
      if (failed) want(failed.value);
    },
    forget() {
      clearTimeout(timer.current);
      timer.current = undefined;
      latest.current = null;
      setWanted(null);
      setFailed(null);
    },
    current: () => (latest.current ? latest.current.value : actual),
  };
}
