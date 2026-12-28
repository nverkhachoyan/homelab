import { Alert } from "react-native";

export function confirmDestructive(
  title: string,
  message: string,
  action: string,
  onConfirm: () => void,
): void {
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    { text: action, style: "destructive", onPress: onConfirm },
  ]);
}
