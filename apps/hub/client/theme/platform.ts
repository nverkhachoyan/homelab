import AsyncStorage from "@react-native-async-storage/async-storage";
import { setBackgroundColorAsync } from "expo-system-ui";
import { parsePreference, THEME_STORAGE_KEY, type ThemePreference } from "./preference";
import { type ColorScheme, palettes } from "./tokens";

export function readPreferenceSync(): ThemePreference | null {
  return null;
}

export async function readPreference(): Promise<ThemePreference | null> {
  try {
    return parsePreference(await AsyncStorage.getItem(THEME_STORAGE_KEY));
  } catch (err) {
    console.warn("could not read the saved theme", err);
    return null;
  }
}

export function savePreference(preference: ThemePreference): void {
  AsyncStorage.setItem(THEME_STORAGE_KEY, preference).catch((err: unknown) => {
    console.warn("could not save the theme", err);
  });
}

export function applyScheme(scheme: ColorScheme): void {
  setBackgroundColorAsync(palettes[scheme].bg).catch((err: unknown) => {
    console.warn("could not set the window background", err);
  });
}
