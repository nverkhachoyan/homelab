import { useCallback } from "react";
import { Linking } from "react-native";
import { useToast } from "../components/Toast";

export function useOpenLink(): (url: string) => void {
  const showToast = useToast();
  return useCallback(
    (url) => {
      Linking.openURL(url).catch(() => showToast("err", "Could not open the link"));
    },
    [showToast],
  );
}
