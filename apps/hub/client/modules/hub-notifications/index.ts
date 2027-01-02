import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

/** A touched notification, or one of the buttons that open the app. */
export interface AndroidNotificationAction {
  /** Empty for a touch on the notification itself. */
  actionIdentifier?: string;
  data: Record<string, string>;
}

interface NativeHubNotifications {
  setNotificationConfig(hubUrl: string, credential: string): Promise<void>;
  clearNotificationConfig(): Promise<void>;
  consumePendingAction(): Promise<AndroidNotificationAction | null>;
  addListener(
    event: "onNotificationAction",
    listener: (action: AndroidNotificationAction) => void,
  ): { remove(): void };
}

// The iOS module of the same name has nothing to call from here.
const native =
  Platform.OS === "android"
    ? requireOptionalNativeModule<NativeHubNotifications>("HubNotifications")
    : null;

/** Whether the app draws the hub's pushes itself. False on iOS, on web and in Expo Go. */
export function isAndroidNativeFcmAvailable(): boolean {
  return native !== null;
}

/** What the native code needs to fetch pictures and answer buttons while the app is closed. */
export async function setAndroidNotificationConfig(
  hubUrl: string,
  credential: string,
): Promise<void> {
  await native?.setNotificationConfig(hubUrl, credential);
}

export async function clearAndroidNotificationConfig(): Promise<void> {
  await native?.clearNotificationConfig();
}

/** The touch that arrived before anything listened, once. */
export async function consumePendingAndroidAction(): Promise<AndroidNotificationAction | null> {
  return (await native?.consumePendingAction()) ?? null;
}

export function addAndroidNotificationActionListener(
  listener: (action: AndroidNotificationAction) => void,
): { remove(): void } {
  return native?.addListener("onNotificationAction", listener) ?? { remove: () => {} };
}
