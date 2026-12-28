import { Minus, Plus } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  Button,
  haptics,
  type Polled,
  SegmentedControl,
  type SegmentedOption,
  Text,
  useAction,
  useCanControl,
} from "../../../client/sdk";
import type { HvacMode, ThermostatControlRequest, ThermostatStatus } from "../types.js";
import { control, PLUGIN_ID } from "./api";

const MODES: SegmentedOption<HvacMode>[] = [
  { value: "off", label: "Off" },
  { value: "heat", label: "Heat" },
  { value: "cool", label: "Cool" },
];
const AUTO_MODE: SegmentedOption<HvacMode> = { value: "auto", label: "Auto" };

const STEP_DEBOUNCE_MS = 450;
const MIN_TARGET_F = 50;
const MAX_TARGET_F = 90;

interface ThermostatPanelProps {
  status: ThermostatStatus;
  setData: Polled<ThermostatStatus>["setData"];
}

export function ThermostatPanel({ status, setData }: ThermostatPanelProps) {
  const { busy, run } = useAction();
  const canControl = useCanControl(PLUGIN_ID);
  const { currentTempF, targetTempF, online, mode: currentMode } = status;
  const [draftTarget, setDraftTarget] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const disabled = busy || !canControl;
  const target = draftTarget ?? targetTempF;

  const apply = (request: ThermostatControlRequest, successText: string) =>
    run(async () => {
      setData(await control(request));
      return successText;
    }, "Thermostat control failed");

  const stepTarget = (delta: number) => {
    if (target === null) return;
    const next = Math.max(MIN_TARGET_F, Math.min(MAX_TARGET_F, target + delta));
    setDraftTarget(next);
    haptics.selection();
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void apply({ targetTempF: next }, `Thermostat target set to ${next}°F`).finally(() => {
        setDraftTarget((current) => (current === next ? null : current));
      });
    }, STEP_DEBOUNCE_MS);
  };

  return (
    <View style={styles.panel}>
      <View style={styles.row}>
        <View style={styles.reading}>
          <Text size={32} weight="600" style={styles.temperature}>
            {currentTempF === null ? "—" : `${currentTempF}°F`}
          </Text>
          <Text color="muted" size={12.5}>
            {canControl ? status.name : `${status.name} · View only`}
          </Text>
        </View>
        {online && target !== null && (
          <View style={styles.stepperBlock}>
            <Text color="muted" size={12}>
              Target
            </Text>
            <View style={styles.stepper}>
              <Button
                icon={Minus}
                label="Decrease target temperature"
                disabled={disabled || target <= MIN_TARGET_F}
                onPress={() => stepTarget(-1)}
              />
              <Text
                aria-live="polite"
                color={draftTarget === null ? "text" : "accent"}
                size={18}
                weight="600"
                style={styles.target}
              >
                {target}°
              </Text>
              <Button
                icon={Plus}
                label="Increase target temperature"
                disabled={disabled || target >= MAX_TARGET_F}
                onPress={() => stepTarget(1)}
              />
            </View>
          </View>
        )}
      </View>
      {online && (
        <SegmentedControl
          label="Thermostat mode"
          options={currentMode === "auto" ? [...MODES, AUTO_MODE] : MODES}
          value={currentMode}
          disabled={disabled}
          onChange={(mode) => void apply({ mode }, `Thermostat mode set to ${mode}`)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 14 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  reading: { flexShrink: 1, gap: 2 },
  temperature: { letterSpacing: -1, lineHeight: 38, fontVariant: ["tabular-nums"] },
  stepperBlock: { alignItems: "center", gap: 4 },
  stepper: { flexDirection: "row", alignItems: "center", gap: 6 },
  target: { minWidth: 44, textAlign: "center", fontVariant: ["tabular-nums"] },
});
