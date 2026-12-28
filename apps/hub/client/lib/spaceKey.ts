import { Platform } from "react-native";

/** React Native Web presses on Space only for buttons, but switches and radios need it too. */
export function pressOnSpace(onPress: () => void): object {
  if (Platform.OS !== "web") return {};
  return {
    onKeyDown: (event: { key: string; preventDefault(): void }) => {
      if (event.key !== " ") return;
      event.preventDefault();
      onPress();
    },
  };
}
