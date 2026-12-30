import { Minus, Plus } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import { Button, Text } from "../../../client/sdk";
import { MAX_TARGET_F, MIN_TARGET_F, type Setpoint } from "./useSetpoint";

interface StepperProps {
  setpoint: Setpoint;
  disabled: boolean;
}

/** After a change that did not go through, it offers that one again. */
export function Stepper({
  setpoint: { target, pending, failed, step, retry },
  disabled,
}: StepperProps) {
  if (failed !== null) {
    return <Button disabled={disabled} onPress={retry}>{`Try ${failed}° again`}</Button>;
  }
  if (target === null) return null;
  return (
    <View style={styles.stepper}>
      <Button
        icon={Minus}
        label="Cooler"
        disabled={disabled || target <= MIN_TARGET_F}
        onPress={() => step(-1)}
      />
      <Text
        aria-live="polite"
        aria-label={`Set to ${target} degrees`}
        color={pending ? "accent" : "text"}
        size={20}
        weight="700"
        style={styles.target}
      >
        {target}°
      </Text>
      <Button
        icon={Plus}
        label="Warmer"
        disabled={disabled || target >= MAX_TARGET_F}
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
    gap: 6,
  },
  target: { minWidth: 48, textAlign: "center", fontVariant: ["tabular-nums"] },
});
