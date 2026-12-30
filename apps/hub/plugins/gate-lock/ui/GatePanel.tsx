import { Lock, LockOpen, TriangleAlert } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import { Button, StatusLine, Text } from "../../../client/sdk";
import { SlideToUnlock } from "./SlideToUnlock";
import type { Gate } from "./useGate";

/** How the gate is, and what can be done about it. */
export function GatePanel({ gate }: { gate: Gate }) {
  const { status, view, failure, run } = gate;
  if (!status || !view) return null;
  const icon = view.locked === null && view.tone === "warn" ? TriangleAlert : Lock;
  return (
    <View style={styles.panel}>
      <StatusLine
        live
        icon={view.locked === false ? LockOpen : icon}
        tone={view.tone}
        busy={view.busy}
        title={view.title}
        detail={view.detail}
        trailing={
          view.check && (
            <Button size="sm" onPress={() => run("refresh")}>
              {view.check}
            </Button>
          )
        }
      />
      {failure && !view.busy && !status.unconfirmed && (
        <Text role="alert" color="err" size={12.5}>
          {failure}
        </Text>
      )}
      {view.canLock && (
        <Button icon={Lock} variant="primary" onPress={() => run("lock")}>
          Lock
        </Button>
      )}
      {view.canUnlock && <SlideToUnlock name={status.name} onUnlock={() => run("unlock")} />}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 12 },
});
