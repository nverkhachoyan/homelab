import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

const KEY = "gate-lock-passcode";

const OPTIONS: SecureStore.SecureStoreOptions = {
  requireAuthentication: true,
  authenticationPrompt: "Unlock the gate",
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

/** Whether this device can keep the passcode behind Face ID or a fingerprint. Browsers cannot. */
export function canSavePasscode(): boolean {
  return Platform.OS !== "web" && SecureStore.canUseBiometricAuthentication();
}

/** Asks for Face ID or a fingerprint. Null if nothing is saved or the person cancelled. */
export async function readPasscode(): Promise<string | null> {
  if (!canSavePasscode()) return null;
  return SecureStore.getItemAsync(KEY, OPTIONS).catch(() => null);
}

export async function savePasscode(passcode: string): Promise<void> {
  await SecureStore.setItemAsync(KEY, passcode, OPTIONS);
}

export async function forgetPasscode(): Promise<void> {
  if (canSavePasscode()) await SecureStore.deleteItemAsync(KEY, OPTIONS);
}
