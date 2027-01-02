import { LockOpen } from "lucide-react-native";
import { useContext, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { ApiError, pluginApi } from "../api";
import { usePendingGateUnlock } from "../auth/push";
import { HubContext } from "../hooks/useHub";
import { useHubConnection } from "../hooks/useHubStatus";
import { errorMessage } from "../lib/format";
import type { GateUnlockRequest } from "../lib/push";
import { metrics, useTheme } from "../theme";
import { Button } from "./Button";
import { Overlay } from "./Overlay";
import { Text } from "./Text";
import { useToast } from "./Toast";

const GATE_PLUGIN = "gate-lock";

/** Asks before doing what a notification's "Unlock Gate" button was pressed for. */
export function GateUnlockModal() {
  const { request, clear } = usePendingGateUnlock();
  return request ? <GateUnlockPrompt request={request} onClose={clear} /> : null;
}

function GateUnlockPrompt({ request, onClose }: { request: GateUnlockRequest; onClose(): void }) {
  // Not `useHub`, which throws until the hub has first answered.
  const status = useContext(HubContext);
  const { error } = useHubConnection();
  const { colors } = useTheme();
  const showToast = useToast();
  const [unlocking, setUnlocking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  // Permission may have been taken away since the push was sent. Not `useCanControl`, which
  // says yes for a plugin that is not there at all.
  const canUnlock =
    status?.plugins.some(({ id }) => id === GATE_PLUGIN) &&
    (status.capabilities ? status.capabilities.plugins[GATE_PLUGIN] === "control" : true);
  // The request goes on by itself, so closing must not look like calling it off.
  const close = () => {
    if (!unlocking) onClose();
  };

  const unlock = async () => {
    setUnlocking(true);
    setFailure(null);
    try {
      await pluginApi(GATE_PLUGIN).post("unlock");
      showToast("ok", "Gate unlocked");
      onClose();
    } catch (err) {
      setFailure(
        err instanceof ApiError
          ? errorMessage(err, "Nothing was sent to the lock")
          : "No answer from the hub. Check the gate before trying again.",
      );
      setUnlocking(false);
    }
  };

  return (
    <Overlay onClose={close}>
      <View style={styles.backdrop}>
        <View
          role="dialog"
          aria-modal
          aria-label="Unlock Gate"
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.borderStrong },
          ]}
        >
          <View style={styles.titles}>
            <Text role="heading" aria-level={2} size={17} weight="600">
              Unlock Gate
            </Text>
            {request.camera && (
              <Text color="muted" size={12.5}>
                {`Doorbell at ${request.camera.replaceAll("_", " ")}`}
              </Text>
            )}
          </View>

          {status === null ? (
            error ? (
              <Text role="alert" color="err" size={13}>
                Cannot reach the hub.
              </Text>
            ) : (
              <ActivityIndicator aria-label="Loading" color={colors.muted} />
            )
          ) : canUnlock ? (
            <Text size={13}>This unlocks the real gate, and whoever is there can come in.</Text>
          ) : (
            <Text role="alert" size={13}>
              You no longer have permission to unlock the gate.
            </Text>
          )}

          {failure && (
            <Text role="alert" color="err" size={12.5}>
              {failure}
            </Text>
          )}

          <View style={styles.actions}>
            <Button disabled={unlocking} onPress={close}>
              {status !== null && !canUnlock ? "Close" : "Cancel"}
            </Button>
            {canUnlock && (
              <Button
                variant="primary"
                icon={LockOpen}
                loading={unlocking}
                disabled={error !== null}
                onPress={() => void unlock()}
              >
                {unlocking ? "Unlocking…" : "Unlock"}
              </Button>
            )}
          </View>
        </View>
      </View>
    </Overlay>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    backgroundColor: "rgba(0, 0, 0, 0.6)",
  },
  card: {
    width: "100%",
    maxWidth: 380,
    gap: 16,
    padding: 18,
    borderWidth: 1,
    borderRadius: metrics.radius,
    borderCurve: "continuous",
  },
  titles: { gap: 2 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 10 },
});
