import { AppState } from "react-native";

export interface ChangeListener {
  onChange(topic: string): void;
  onReconnect(): void;
}

export function isInForeground(): boolean {
  return AppState.currentState !== "background";
}

export function onForeground(listener: () => void): () => void {
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") listener();
  });
  return () => subscription.remove();
}

/** React Native has no EventSource, so phones rely on polling. */
export function listenForChanges(_listener: ChangeListener): () => void {
  return () => {};
}
