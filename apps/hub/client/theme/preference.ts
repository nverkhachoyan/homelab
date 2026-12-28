export type ThemePreference = "system" | "dark" | "light";

export const THEME_STORAGE_KEY = "hub-theme";

const ORDER: ThemePreference[] = ["system", "dark", "light"];

export function parsePreference(value: string | null | undefined): ThemePreference | null {
  return ORDER.find((preference) => preference === value) ?? null;
}

export function nextPreference(current: ThemePreference): ThemePreference {
  return ORDER[(ORDER.indexOf(current) + 1) % ORDER.length];
}
