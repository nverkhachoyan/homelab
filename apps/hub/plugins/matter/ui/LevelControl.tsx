import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { type Setpoint, Stepper } from "../../../client/sdk";
import { Slider } from "./Slider";

interface LevelControlProps {
  label: string;
  labelWidth?: number;
  lessLabel: string;
  moreLabel: string;
  setpoint: Setpoint;
  disabled: boolean;
  format(value: number): string;
}

/** A percentage to set in steps or by dragging. The stepper shows the value for both. */
export function LevelControl({
  label,
  labelWidth,
  lessLabel,
  moreLabel,
  setpoint,
  disabled,
  format,
}: LevelControlProps) {
  const [preview, setPreview] = useState<number | null>(null);
  return (
    <View style={styles.level}>
      <Stepper
        setpoint={setpoint}
        preview={preview}
        lessLabel={lessLabel}
        moreLabel={moreLabel}
        disabled={disabled}
        format={format}
      />
      <Slider
        label={label}
        labelWidth={labelWidth}
        min={setpoint.min}
        max={setpoint.max}
        value={setpoint.value}
        disabled={disabled}
        hideValue
        format={(value) => (value === null ? "—" : format(value))}
        onPreview={setPreview}
        onCommit={setpoint.want}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  level: { gap: 4 },
});
