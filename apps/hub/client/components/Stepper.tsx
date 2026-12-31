import { Minus, Plus } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import type { Setpoint } from "../hooks/useSetpoint";
import { Button } from "./Button";
import { Text } from "./Text";

export interface StepperProps {
  setpoint: Setpoint;
  /** What the buttons do, for screen readers. */
  lessLabel: string;
  moreLabel: string;
  disabled: boolean;
  /** Leaves room for a percentage on half of a phone's width. */
  compact?: boolean;
  /** Shown in place of the setpoint, such as while a slider for it is being dragged. */
  preview?: number | null;
  format(value: number): string;
}

/** After a change that did not go through, it offers that one again. */
export function Stepper({
  setpoint: { value, pending, failed, min, max, step, retry },
  lessLabel,
  moreLabel,
  disabled,
  compact = false,
  preview = null,
  format,
}: StepperProps) {
  const shown = preview ?? value;
  if (failed !== null && preview === null) {
    return <Button disabled={disabled} onPress={retry}>{`Try ${format(failed)} again`}</Button>;
  }
  if (shown === null) return null;
  const text = format(shown);
  return (
    <View style={styles.stepper}>
      <Button
        icon={Minus}
        label={lessLabel}
        disabled={disabled || shown <= min}
        onPress={() => step(-1)}
      />
      <Text
        aria-live="polite"
        aria-label={`Set to ${text}`}
        color={pending || preview !== null ? "accent" : "text"}
        size={compact ? 15 : 20}
        weight="700"
        numberOfLines={1}
        adjustsFontSizeToFit
        style={styles.value}
      >
        {text}
      </Text>
      <Button
        icon={Plus}
        label={moreLabel}
        disabled={disabled || shown >= max}
        onPress={() => step(1)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  value: { flex: 1, minWidth: 0, textAlign: "center", fontVariant: ["tabular-nums"] },
});
