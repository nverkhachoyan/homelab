import { type Setpoint, useChange, useSetpoint } from "../../../client/sdk";
import type { BlindsCommand, ScheduledBlinds } from "../types.js";
import { controlBlinds } from "./api";

function toCommand(openPercent: number): BlindsCommand {
  if (openPercent === 100) return { action: "open" };
  return openPercent === 0 ? { action: "close" } : { action: "position", openPercent };
}

export interface BlindsControl {
  /** Where the blinds are going, or else where they are. */
  position: Setpoint;
  isMoving: boolean;
  isStopping: boolean;
  /** What did not work. */
  failure: string | null;
  stop(): void;
}

export function useBlinds(
  { id, moving, openPercent, targetPercent }: ScheduledBlinds,
  onChange: (blinds: ScheduledBlinds) => void,
): BlindsControl {
  const stopping = useChange();
  const send = async (command: BlindsCommand) => onChange(await controlBlinds(id, command));
  const position = useSetpoint({
    // Moving takes them a while, and until then the old position would look like a failure.
    value: moving ? (targetPercent ?? openPercent) : openPercent,
    min: 0,
    max: 100,
    step: 10,
    send: (percent) => send(toCommand(percent)),
  });
  return {
    position,
    isMoving: moving || position.pending,
    isStopping: stopping.busy,
    failure: position.failed === null ? stopping.failure : "It didn't move",
    stop() {
      position.forget();
      stopping.run(() => send({ action: "stop" }), "It didn't stop");
    },
  };
}
