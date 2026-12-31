import { haptics } from "../lib/haptics";
import { type Range, stepFrom } from "../lib/steps";
import { useWanted, type Wanted } from "./useWanted";

const STEP_DEBOUNCE_MS = 450;

export interface Setpoint extends Wanted<number> {
  min: number;
  max: number;
  step(direction: 1 | -1): void;
}

export interface SetpointOptions extends Range {
  /** What the device is set to. */
  value: number | null;
  send(value: number): Promise<unknown>;
}

/** A number to choose. Several quick steps are sent in one go after the last of them. */
export function useSetpoint({ value, send, min, max, step }: SetpointOptions): Setpoint {
  const wanted = useWanted(value, send);
  return {
    ...wanted,
    min,
    max,
    step(direction) {
      const from = wanted.current();
      if (from === null) return;
      haptics.selection();
      wanted.want(stepFrom(from, direction, { min, max, step }), STEP_DEBOUNCE_MS);
    },
  };
}
