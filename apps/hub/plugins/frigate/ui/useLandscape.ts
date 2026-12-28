import { lockAsync, OrientationLock, unlockAsync } from "expo-screen-orientation";
import { useEffect } from "react";
import { Platform, useWindowDimensions } from "react-native";

/** Phones turn, and larger screens have the room either way. */
const PHONE_WIDTH = 600;

export function useIsPhone(): boolean {
  const { width, height } = useWindowDimensions();
  return Math.min(width, height) < PHONE_WIDTH;
}

/** Turns a phone sideways for as long as the component is there. */
export function useLandscape(enabled: boolean): void {
  const isPhone = useIsPhone();
  const turns = enabled && isPhone && Platform.OS !== "web";
  useEffect(() => {
    if (!turns) return;
    lockAsync(OrientationLock.LANDSCAPE).catch(() => {});
    return () => {
      // Unlocking alone leaves iPhones sideways until they are next turned.
      lockAsync(OrientationLock.PORTRAIT_UP)
        .then(unlockAsync)
        .catch(() => {});
    };
  }, [turns]);
}
