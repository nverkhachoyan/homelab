import { Lock, LockOpen } from "lucide-react-native";
import { useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";
import {
  Button,
  formatTimeAgo,
  haptics,
  type Polled,
  Text,
  useAction,
  useCanControl,
  useIsActive,
} from "../../../client/sdk";
import type { LockStatus } from "../types.js";
import { lock, PLUGIN_ID, refresh, unlock } from "./api";

const STALE_MS = 60_000;

interface LockPanelProps {
  polled: Polled<LockStatus>;
  status: LockStatus;
}

export function LockPanel({ polled, status }: LockPanelProps) {
  const { busy, run } = useAction();
  const canControl = useCanControl(PLUGIN_ID);
  const disabled = busy || !status.bridgeOnline || !canControl;
  useConnectEarly(polled, status, canControl);

  const sendUnlock = () =>
    void run(async () => {
      polled.setData(await unlock());
      haptics.success();
      return `${status.name} unlocked`;
    }, "Unlocking failed");

  const sendLock = () =>
    void run(async () => {
      polled.setData(await lock());
      return `${status.name} locked`;
    }, "Locking failed");

  return (
    <View style={styles.row}>
      <Text color="muted" size={12.5} style={styles.detail}>
        {busy ? "Connecting to the lock…" : describeDetails(status)}
      </Text>
      <View style={styles.actions}>
        <Button icon={Lock} disabled={disabled} onPress={sendLock}>
          Lock
        </Button>
        <Button icon={LockOpen} disabled={disabled} onPress={sendUnlock}>
          Unlock
        </Button>
      </View>
    </View>
  );
}

/** Connecting takes a few seconds, so it starts when the page opens rather than at the first tap. */
function useConnectEarly(polled: Polled<LockStatus>, status: LockStatus, canControl: boolean) {
  const isActive = useIsActive();
  const wasActive = useRef(false);
  const isStale = !status.checkedAt || Date.now() - Date.parse(status.checkedAt) > STALE_MS;
  const shouldConnect = isActive && canControl && status.bridgeOnline;
  const { setData } = polled;
  useEffect(() => {
    if (shouldConnect && !wasActive.current && isStale) {
      // The card already shows when the lock is out of reach.
      refresh().then(setData, () => {});
    }
    wasActive.current = shouldConnect;
  }, [shouldConnect, isStale, setData]);
}

function describeDetails({ bridgeOnline, batteryPercent, checkedAt }: LockStatus): string {
  if (!bridgeOnline) return "The Bluetooth bridge is offline";
  const parts = [
    ...(batteryPercent === null ? [] : [`Battery ${batteryPercent}%`]),
    ...(checkedAt ? [`Checked ${formatTimeAgo(checkedAt)}`] : []),
  ];
  return parts.join(" · ") || "Not checked yet";
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  detail: { flexGrow: 1, flexShrink: 1, flexBasis: 130 },
  actions: { flexDirection: "row", alignItems: "center", gap: 8 },
});
