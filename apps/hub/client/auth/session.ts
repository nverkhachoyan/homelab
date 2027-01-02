import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { DEFAULT_HUB_URL, normalizeHubUrl, type SavedToken, tokenForHub } from "../lib/auth";
import type { Connection } from "../lib/http";
import {
  PUSH_PREVIEW_KEYCHAIN_KEY,
  PUSH_PREVIEW_KEYCHAIN_SERVICE,
  serializePushPreviewCredential,
} from "../lib/push";
import {
  clearAndroidNotificationConfig,
  isAndroidNativeFcmAvailable,
  setAndroidNotificationConfig,
} from "../modules/hub-notifications";

const HUB_URL_KEY = "hub-url";
const TOKEN_KEY = "hub-session";

let hubUrl = DEFAULT_HUB_URL;
let token: string | null = null;

export const signsOutOffline = true;

export function getHubUrl(): string {
  return hubUrl;
}

export function getConnection(): Connection {
  return { baseUrl: hubUrl, token, credentials: "omit" };
}

export async function loadSession(): Promise<void> {
  try {
    hubUrl = normalizeHubUrl((await AsyncStorage.getItem(HUB_URL_KEY)) ?? "") ?? DEFAULT_HUB_URL;
  } catch (err) {
    console.warn("could not read the hub address", err);
  }
  try {
    token = tokenForHub(await SecureStore.getItemAsync(TOKEN_KEY), hubUrl);
  } catch (err) {
    console.warn("could not read the saved session", err);
  }
}

export async function saveHubUrl(next: string): Promise<void> {
  if (next === hubUrl) return;
  await clearSession();
  hubUrl = next;
  await AsyncStorage.setItem(HUB_URL_KEY, next);
}

export async function saveToken(next: string): Promise<void> {
  token = next;
  const saved: SavedToken = { hubUrl, token: next };
  await SecureStore.setItemAsync(TOKEN_KEY, JSON.stringify(saved), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

export async function clearSession(): Promise<void> {
  token = null;
  try {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
  } catch (err) {
    console.warn("could not remove the saved session", err);
  }
  await clearPushPreviewCredential();
}

/** Where the iOS notification extension can read, unlike the session above. */
function sharedKeychain(): SecureStore.SecureStoreOptions | null {
  const accessGroup: unknown = Constants.expoConfig?.extra?.pushPreviewKeychainGroup;
  if (typeof accessGroup !== "string" || !accessGroup) return null;
  return { keychainService: PUSH_PREVIEW_KEYCHAIN_SERVICE, accessGroup };
}

export async function savePushPreviewCredential(snapshotToken: string): Promise<void> {
  if (isAndroidNativeFcmAvailable()) {
    const address = normalizeHubUrl(hubUrl);
    if (!address || !snapshotToken) return;
    try {
      await setAndroidNotificationConfig(address, snapshotToken);
    } catch (err) {
      console.warn("could not save the notification picture credential", err);
    }
    return;
  }
  if (Platform.OS !== "ios") return;
  const keychain = sharedKeychain();
  if (!keychain) {
    console.warn("notification pictures are off: the build has no APPLE_TEAM_ID");
    return;
  }
  const credential = serializePushPreviewCredential(hubUrl, snapshotToken);
  if (!credential) return;
  try {
    await SecureStore.setItemAsync(PUSH_PREVIEW_KEYCHAIN_KEY, credential, {
      ...keychain,
      // A push can arrive while the phone is locked.
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
  } catch (err) {
    console.warn("could not save the notification picture credential", err);
  }
}

export async function clearPushPreviewCredential(): Promise<void> {
  if (isAndroidNativeFcmAvailable()) {
    try {
      await clearAndroidNotificationConfig();
    } catch (err) {
      console.warn("could not remove the notification picture credential", err);
    }
    return;
  }
  if (Platform.OS !== "ios") return;
  const keychain = sharedKeychain();
  if (!keychain) return;
  try {
    await SecureStore.deleteItemAsync(PUSH_PREVIEW_KEYCHAIN_KEY, keychain);
  } catch (err) {
    console.warn("could not remove the notification picture credential", err);
  }
}
