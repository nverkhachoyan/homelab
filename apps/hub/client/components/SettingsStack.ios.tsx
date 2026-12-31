import { Stack } from "expo-router/stack";
import { useTheme } from "../theme";

export function SettingsStack() {
  const { colors } = useTheme();
  return (
    <Stack
      screenOptions={{
        headerBackButtonDisplayMode: "minimal",
        headerTransparent: true,
        contentStyle: { backgroundColor: colors.bg },
      }}
    />
  );
}
