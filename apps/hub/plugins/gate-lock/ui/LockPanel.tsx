import { Lock, LockOpen } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  ApiError,
  Button,
  formatTimeAgo,
  haptics,
  type Polled,
  Reveal,
  Switch,
  Text,
  TextField,
  useAction,
  useCanControl,
  useHub,
  useIsActive,
} from "../../../client/sdk";
import type { LockStatus } from "../types.js";
import { lock, PLUGIN_ID, refresh, unlock } from "./api";
import { canSavePasscode, forgetPasscode, readPasscode, savePasscode } from "./savedPasscode";

const STALE_MS = 60_000;
const MIN_PASSCODE_LENGTH = 6;

interface LockPanelProps {
  polled: Polled<LockStatus>;
  status: LockStatus;
}

const isWrongPasscode = (err: unknown) => err instanceof ApiError && err.status === 403;

export function LockPanel({ polled, status }: LockPanelProps) {
  const { busy, run } = useAction();
  const canControl = useCanControl(PLUGIN_ID);
  const isAdmin = useHub().user?.role === "admin";
  const [isAsking, setIsAsking] = useState(false);
  const [passcode, setPasscode] = useState("");
  const [remember, setRemember] = useState(true);
  const disabled = busy || !status.bridgeOnline || !canControl;
  useConnectEarly(polled, status, canControl);

  const sendUnlock = async (candidate: string) => {
    polled.setData(await unlock(candidate));
    haptics.success();
    return `${status.name} unlocked`;
  };

  const startUnlock = () =>
    void run(async () => {
      const saved = await readPasscode();
      if (saved === null) {
        setIsAsking(true);
        return undefined;
      }
      try {
        return await sendUnlock(saved);
      } catch (err) {
        if (isWrongPasscode(err)) {
          // It was changed on the hub.
          await forgetPasscode();
          setIsAsking(true);
        }
        throw err;
      }
    }, "Unlocking failed");

  const submitPasscode = () =>
    void run(async () => {
      const entered = passcode;
      setPasscode("");
      const message = await sendUnlock(entered);
      setIsAsking(false);
      // The gate is open either way, so a declined Face ID prompt is not an error.
      if (canSavePasscode() && remember) await savePasscode(entered).catch(() => {});
      return message;
    }, "Unlocking failed");

  const sendLock = () =>
    void run(async () => {
      polled.setData(await lock());
      return `${status.name} locked`;
    }, "Locking failed");

  return (
    <>
      <View style={styles.row}>
        <Text color="muted" size={12.5} style={styles.detail}>
          {busy ? "Connecting to the lock…" : describeDetails(status)}
        </Text>
        <View style={styles.actions}>
          <Button icon={Lock} disabled={disabled} onPress={sendLock}>
            Lock
          </Button>
          {isAdmin && (
            <Button icon={LockOpen} disabled={disabled || isAsking} onPress={startUnlock}>
              Unlock
            </Button>
          )}
        </View>
      </View>
      {isAsking && (
        <Reveal>
          <View style={styles.form}>
            <TextField
              label="Unlock passcode"
              placeholder="Unlock passcode"
              value={passcode}
              onChangeText={(text) => setPasscode(text.replace(/\D/g, ""))}
              onSubmitEditing={() => passcode.length >= MIN_PASSCODE_LENGTH && submitPasscode()}
              secureTextEntry
              inputMode="numeric"
              autoComplete="off"
              autoFocus
              disabled={busy}
            />
            {canSavePasscode() && (
              <Switch
                label="Use Face ID or fingerprint next time"
                checked={remember}
                disabled={busy}
                onChange={setRemember}
              />
            )}
            <View style={styles.actions}>
              <Button
                variant="primary"
                loading={busy}
                disabled={disabled || passcode.length < MIN_PASSCODE_LENGTH}
                onPress={submitPasscode}
              >
                Unlock
              </Button>
              <Button
                variant="ghost"
                disabled={busy}
                onPress={() => {
                  setPasscode("");
                  setIsAsking(false);
                }}
              >
                Cancel
              </Button>
            </View>
          </View>
        </Reveal>
      )}
    </>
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
  form: { gap: 12 },
  actions: { flexDirection: "row", alignItems: "center", gap: 8 },
});
