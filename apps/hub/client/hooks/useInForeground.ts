import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { isInForeground } from "./live";

/** False while the app is in the background, or on web while its tab is hidden. */
export function useInForeground(): boolean {
  const [inForeground, setInForeground] = useState(isInForeground);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) =>
      setInForeground(state !== "background"),
    );
    return () => subscription.remove();
  }, []);
  return inForeground;
}
