import { router } from "expo-router";
import { Stack } from "expo-router/stack";

export function CloseButton() {
  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button
        icon="xmark"
        accessibilityLabel="Close"
        onPress={() => router.dismissTo("/overview")}
      />
    </Stack.Toolbar>
  );
}
