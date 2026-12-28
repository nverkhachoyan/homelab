import { StatusBar } from "expo-status-bar";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useColorScheme } from "react-native";
import { palettes } from "./appearance";
import { applyScheme, readPreference, readPreferenceSync, savePreference } from "./platform";
import { nextPreference, type ThemePreference } from "./preference";
import type { ColorScheme, ThemeColors } from "./tokens";

export interface Theme {
  preference: ThemePreference;
  scheme: ColorScheme;
  colors: ThemeColors;
  setPreference(preference: ThemePreference): void;
  cycleTheme(): void;
}

const ThemeContext = createContext<Theme | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const systemScheme = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>(
    () => readPreferenceSync() ?? "system",
  );
  const hasChosen = useRef(false);

  useEffect(() => {
    let active = true;
    void readPreference().then((saved) => {
      if (active && saved && !hasChosen.current) setPreferenceState(saved);
    });
    return () => {
      active = false;
    };
  }, []);

  const setPreference = useCallback((next: ThemePreference) => {
    hasChosen.current = true;
    setPreferenceState(next);
    savePreference(next);
  }, []);
  const cycleTheme = useCallback(
    () => setPreference(nextPreference(preference)),
    [preference, setPreference],
  );

  const systemTheme: ColorScheme = systemScheme === "light" ? "light" : "dark";
  const scheme = preference === "system" ? systemTheme : preference;

  useEffect(() => applyScheme(scheme, preference), [scheme, preference]);

  const theme = useMemo<Theme>(
    () => ({ preference, scheme, colors: palettes[scheme], setPreference, cycleTheme }),
    [preference, scheme, setPreference, cycleTheme],
  );

  return (
    <ThemeContext value={theme}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      {children}
    </ThemeContext>
  );
}

export function useTheme(): Theme {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error("useTheme only works inside ThemeProvider");
  return theme;
}
