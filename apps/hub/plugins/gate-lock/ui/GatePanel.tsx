import { CircleHelp, Lock, LockOpen, TriangleAlert } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import { Button, StatusLine, Text } from "../../../client/sdk";
import type { GateView } from "./describe";
import { SlideToUnlock } from "./SlideToUnlock";
import type { Gate } from "./useGate";

/** A padlock says that it is locked, so it only shows while that is certain. */
function findIcon({ locked, tone }: GateView) {
  if (locked === null) return tone === "warn" ? TriangleAlert : CircleHelp;
  return locked ? Lock : LockOpen;
}

/** How the gate is, and what can be done about it. */
export function GatePanel({ gate }: { gate: Gate }) {
  const { status, view, failure, run } = gate;
  if (!status || !view) return null;
  const isLocking = view.sending === "lock";
  const isUnlocking = view.sending === "unlock";
  return (
    <View style={styles.panel}>
      <StatusLine
        live
        icon={findIcon(view)}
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
      {(view.canLock || view.canUnlock || view.sending) && (
        <View style={styles.actions}>
          {(view.canLock || isLocking) && (
            <Button icon={Lock} variant="primary" loading={isLocking} onPress={() => run("lock")}>
              {isLocking ? "Locking…" : "Lock"}
            </Button>
          )}
          {(view.canUnlock || isUnlocking) && (
            <SlideToUnlock
              name={status.name}
              unlocking={isUnlocking}
              onUnlock={() => run("unlock")}
            />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 12 },
  // As high as the slider, so that nothing below moves while the gate does.
  actions: { minHeight: 56, justifyContent: "center", gap: 12 },
});
