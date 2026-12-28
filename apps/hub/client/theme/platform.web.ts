import { parsePreference, THEME_STORAGE_KEY, type ThemePreference } from "./preference";
import { type ColorScheme, palettes } from "./tokens";

export function readPreferenceSync(): ThemePreference | null {
  try {
    return parsePreference(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return null;
  }
}

export async function readPreference(): Promise<ThemePreference | null> {
  return readPreferenceSync();
}

export function savePreference(preference: ThemePreference): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch (err) {
    console.warn("could not save the theme", err);
  }
}

export function applyScheme(scheme: ColorScheme): void {
  document.documentElement.dataset.theme = scheme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", palettes[scheme].bg);
}
