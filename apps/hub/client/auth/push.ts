import Constants, { ExecutionEnvironment } from "expo-constants";
import * as Device from "expo-device";
import type * as NotificationsModule from "expo-notifications";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { devicesApi } from "../api";
import { useInForeground } from "../hooks/useInForeground";
import { pushTarget } from "../lib/push";
import { clearPushPreviewCredential, getConnection, savePushPreviewCredential } from "./session";

const isSupported =
  Device.isDevice && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;

let registeredToken: string | null = null;
let registering: Promise<void> | null = null;

// Expo Go on Android throws as soon as expo-notifications loads.
const loadNotifications = (): typeof NotificationsModule => require("expo-notifications");

async function register(isCurrent: () => boolean): Promise<void> {
  const projectId: unknown = Constants.expoConfig?.extra?.eas?.projectId;
  if (typeof projectId !== "string") return;
  const Notifications = loadNotifications();
  const platform = Platform.OS === "ios" ? "ios" : "android";
  if (platform === "android") {
    // Android 13 asks for permission only once a channel exists.
    await Notifications.setNotificationChannelAsync("default", {
      name: "Alerts",
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  let { granted, canAskAgain } = await Notifications.getPermissionsAsync();
  if (!granted && canAskAgain) ({ granted } = await Notifications.requestPermissionsAsync());
  if (!granted || !isCurrent()) return;

  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
  if (!isCurrent()) return;
  registeredToken = token;
  const session = getConnection().token;
  const { snapshotToken } = await devicesApi.registerPushToken(
    token,
    platform,
    Constants.deviceName?.trim().slice(0, 120),
  );
  // The answer to a session that has since ended or moved to another hub is not kept.
  if (platform === "ios" && snapshotToken && getConnection().token === session) {
    await savePushPreviewCredential(snapshotToken);
  }
}

function openTarget(response: NotificationsModule.NotificationResponse): void {
  const target = pushTarget(response.notification.request.content.data);
  loadNotifications().clearLastNotificationResponse();
  if (target) router.navigate(target);
}

/** Registers this device for the signed-in user, and opens the page of a tapped notification. */
export function usePushNotifications(): void {
  useEffect(() => {
    if (!isSupported) return;
    const Notifications = loadNotifications();
    let current = true;

    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });

    registering = register(() => current).catch((err: unknown) => {
      console.warn("could not register for push notifications", err);
    });

    const subscription = Notifications.addNotificationResponseReceivedListener(openTarget);
    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response && current) openTarget(response);
      })
      .catch((err: unknown) => console.warn("could not read the opened notification", err));

    return () => {
      current = false;
      subscription.remove();
    };
  }, []);
}

/** Whether the phone itself keeps every alert away. Checked again on the way back from Settings. */
export function usePushBlocked(): boolean {
  const inForeground = useInForeground();
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    if (!isSupported || !inForeground) return;
    loadNotifications()
      .getPermissionsAsync()
      .then(({ granted }) => setBlocked(!granted))
      .catch((err: unknown) => console.warn("could not read the notification permission", err));
  }, [inForeground]);
  return blocked;
}

/** Best effort: ending the session also makes the hub forget the device. */
export async function unregisterPush(): Promise<void> {
  const token = registeredToken;
  registeredToken = null;
  if (token) {
    try {
      await registering;
      await devicesApi.unregisterPushToken(token);
    } catch (err) {
      console.warn("could not unregister from push notifications", err);
    }
  }
  // Last, so that it also removes what a registration still in flight has just saved.
  await clearPushPreviewCredential();
}
