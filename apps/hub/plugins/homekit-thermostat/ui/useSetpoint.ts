import { useCallback, useEffect, useRef, useState } from "react";
import { haptics, type Polled } from "../../../client/sdk";
import type { ThermostatStatus } from "../types.js";
import { control } from "./api";

const STEP_DEBOUNCE_MS = 450;
const FAILURE_MS = 20_000;
export const MIN_TARGET_F = 50;
export const MAX_TARGET_F = 90;

export interface Setpoint {
  /** What was asked for, or else what the thermostat is set to. */
  target: number | null;
  /** Whether the thermostat has yet to confirm the target. */
  pending: boolean;
  /** The target that did not go through. */
  failed: number | null;
  step(delta: number): void;
  retry(): void;
}

/** Changes the target in one go after the last of several taps. */
export function useSetpoint({
  data,
  setData,
}: Pick<Polled<ThermostatStatus>, "data" | "setData">): Setpoint {
  const [wanted, setWanted] = useState<number | null>(null);
  const [failed, setFailed] = useState<number | null>(null);
  const latest = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const send = useCallback(async () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const targetTempF = latest.current;
    if (targetTempF === null) return;
    let isSet = true;
    try {
      setData(await control({ targetTempF }));
    } catch {
      isSet = false;
    }
    // Somebody may have tapped on in the meantime, and then only the newer target counts.
    if (latest.current !== targetTempF) return;
    latest.current = null;
    setWanted(null);
    if (isSet) return;
    haptics.error();
    setFailed(targetTempF);
  }, [setData]);

  const want = (targetTempF: number, delayMs: number) => {
    latest.current = targetTempF;
    setWanted(targetTempF);
    setFailed(null);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void send(), delayMs);
  };

  // Leaving the page right after a tap still counts.
  useEffect(
    () => () => {
      if (timer.current !== undefined) void send();
    },
    [send],
  );
  useEffect(() => {
    if (failed === null) return;
    const forget = setTimeout(() => setFailed(null), FAILURE_MS);
    return () => clearTimeout(forget);
  }, [failed]);

  const target = wanted ?? data?.targetTempF ?? null;
  return {
    target,
    pending: wanted !== null,
    failed,
    step(delta) {
      // Quick taps come before the screen has caught up with the last one.
      const from = latest.current ?? target;
      if (from === null) return;
      haptics.selection();
      want(Math.max(MIN_TARGET_F, Math.min(MAX_TARGET_F, from + delta)), STEP_DEBOUNCE_MS);
    },
    retry() {
      if (failed !== null) want(failed, 0);
    },
  };
}
