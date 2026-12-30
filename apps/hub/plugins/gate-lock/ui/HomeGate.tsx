import { StyleSheet, View } from "react-native";
import { Skeleton, Text } from "../../../client/sdk";
import { GatePanel } from "./GatePanel";
import { useGate } from "./useGate";

const LOW_BATTERY_PERCENT = 20;

/** Below the camera, so that whoever unlocks the gate sees who is there. */
export function HomeGate() {
  const gate = useGate();
  const { status, error } = gate;
  if (!status) {
    return (
      <View style={styles.gate}>
        <Text weight="600">{error ? "Gate not known" : "Gate"}</Text>
        {!error && <Skeleton height={44} radius={22} />}
      </View>
    );
  }
  const { batteryPercent } = status;
  return (
    <View style={styles.gate}>
      <GatePanel gate={gate} />
      {batteryPercent !== null && batteryPercent <= LOW_BATTERY_PERCENT && (
        <Text color="warn" size={12.5}>
          {`The lock's battery is low (${batteryPercent}%)`}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  gate: { gap: 12 },
});
