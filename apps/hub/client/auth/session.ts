import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { DEFAULT_HUB_URL, normalizeHubUrl, type SavedToken, tokenForHub } from "../lib/auth";
import type { Connection } from "../lib/http";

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
}
