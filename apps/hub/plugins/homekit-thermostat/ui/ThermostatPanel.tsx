import {
  type Polled,
  Reading,
  SegmentedControl,
  type SegmentedOption,
  useCanControl,
  useChange,
  useIsConnected,
} from "../../../client/sdk";
import type { HvacMode, ThermostatStatus } from "../types.js";
import { control, PLUGIN_ID } from "./api";
import { describeMode } from "./describe";
import { TargetStepper } from "./TargetStepper";
import { useTarget } from "./useTarget";

const MODES: SegmentedOption<HvacMode>[] = [
  { value: "off", label: "Off" },
  { value: "heat", label: "Heat" },
  { value: "cool", label: "Cool" },
];
const AUTO_MODE: SegmentedOption<HvacMode> = { value: "auto", label: "Auto" };

interface ThermostatPanelProps {
  polled: Polled<ThermostatStatus>;
  status: ThermostatStatus;
}

export function ThermostatPanel({ polled, status }: ThermostatPanelProps) {
  const { busy, failure, run } = useChange();
  const setpoint = useTarget(polled);
  const canControl = useCanControl(PLUGIN_ID);
  const isConnected = useIsConnected();
  const { currentTempF, targetTempF, online, mode } = status;
  const { value: target, failed } = setpoint;

  const problem = failed !== null ? `Didn't change. Still set to ${targetTempF ?? "—"}°.` : failure;
  const hasTarget = online && mode !== "off" && target !== null;
  const detail = !online
    ? "Offline"
    : hasTarget && !canControl
      ? `${describeMode(status)} ${target}°`
      : describeMode(status);

  return (
    <>
      <Reading
        value={currentTempF === null ? "—" : `${currentTempF}° inside`}
        detail={problem ?? detail}
        detailColor={problem ? "err" : undefined}
      />
      {canControl && hasTarget && (
        <TargetStepper setpoint={setpoint} disabled={busy || !isConnected} />
      )}
      {canControl && online && (
        <SegmentedControl
          label="Thermostat mode"
          options={mode === "auto" ? [...MODES, AUTO_MODE] : MODES}
          value={mode}
          disabled={busy || !isConnected}
          onChange={(next) =>
            run(async () => polled.setData(await control({ mode: next })), "The mode didn't change")
          }
        />
      )}
    </>
  );
}
