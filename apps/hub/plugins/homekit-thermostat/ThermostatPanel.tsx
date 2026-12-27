import { Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type Polled, useAction } from "../../web/sdk";
import { control } from "./api";
import type { HvacMode, ThermostatControlRequest, ThermostatStatus } from "./types.js";

const MODE_LABELS: Record<HvacMode, string> = {
  off: "Off",
  heat: "Heat",
  cool: "Cool",
  auto: "Auto",
};

const STEP_DEBOUNCE_MS = 450;

interface ThermostatPanelProps {
  status: ThermostatStatus;
  setData: Polled<ThermostatStatus>["setData"];
}

export function ThermostatPanel({ status, setData }: ThermostatPanelProps) {
  const { busy, run } = useAction();
  const { currentTempF, targetTempF, online, mode: currentMode } = status;
  const [draftTarget, setDraftTarget] = useState<number | null>(null);
  const timer = useRef<number>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const modes: HvacMode[] = ["off", "heat", "cool"];
  if (currentMode === "auto") modes.push("auto");

  const apply = (request: ThermostatControlRequest, successText: string) =>
    run(async () => {
      setData(await control(request));
      return successText;
    }, "Thermostat control failed");

  const displayedTarget = draftTarget ?? targetTempF;

  const stepTarget = (delta: number) => {
    if (displayedTarget === null) return;
    const next = displayedTarget + delta;
    setDraftTarget(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      void apply({ targetTempF: next }, `Thermostat target set to ${next}°F`).finally(() => {
        setDraftTarget((current) => (current === next ? null : current));
      });
    }, STEP_DEBOUNCE_MS);
  };

  return (
    <div className="climate-block">
      <div className="split-row">
        <div>
          <div className="temp-readout">{currentTempF !== null ? `${currentTempF}°F` : "—"}</div>
          <div className="control-sub">{status.name}</div>
        </div>
        {online && displayedTarget !== null && (
          <div className="temp-stepper-wrap">
            <span className="stat-label">Target</span>
            <div className="temp-stepper">
              <button
                type="button"
                className="btn-secondary"
                disabled={busy}
                onClick={() => stepTarget(-1)}
                aria-label="Decrease target temperature"
              >
                <Minus size={14} />
              </button>
              <span className={`temp-target ${draftTarget !== null ? "pending" : ""}`}>
                {displayedTarget}°
              </span>
              <button
                type="button"
                className="btn-secondary"
                disabled={busy}
                onClick={() => stepTarget(1)}
                aria-label="Increase target temperature"
              >
                <Plus size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {online && (
        <div className="segmented">
          {modes.map((mode) => (
            <button
              key={mode}
              type="button"
              className={`seg-btn ${currentMode === mode ? "active" : ""}`}
              aria-pressed={currentMode === mode}
              disabled={busy}
              onClick={() => void apply({ mode }, `Thermostat mode set to ${mode}`)}
            >
              {MODE_LABELS[mode]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
