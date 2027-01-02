import Constants, { ExecutionEnvironment } from "expo-constants";
import * as Device from "expo-device";
import type * as NotificationsModule from "expo-notifications";
import { router } from "expo-router";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { alertsApi, devicesApi } from "../api";
import { useInForeground } from "../hooks/useInForeground";
import {
  type GateUnlockRequest,
  PUSH_ACTIONS,
  PUSH_CATEGORIES,
  type PushTarget,
  resolveNotificationAction,
} from "../lib/push";
import {
  addAndroidNotificationActionListener,
  consumePendingAndroidAction,
  isAndroidNativeFcmAvailable,
} from "../modules/hub-notifications";
import {
  clearPushPreviewCredential,
  getConnection,
  loadSession,
  savePushPreviewCredential,
} from "./session";

const isSupported =
  Device.isDevice && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;

let registeredToken: string | null = null;
let registering: Promise<void> | null = null;

// Expo Go on Android throws as soon as expo-notifications loads.
const loadNotifications = (): typeof NotificationsModule => require("expo-notifications");

/** A page that a notification asked for waits here until somebody signed in can see it. */
let waitingPage: PushTarget | null = null;
let canOpen = false;

function openWaitingPage(): void {
  if (!canOpen || !waitingPage) return;
  const target = waitingPage;
  waitingPage = null;
  router.navigate(target);
}

let unlockRequest: GateUnlockRequest | null = null;
const unlockListeners = new Set<() => void>();

function askToUnlock(request: GateUnlockRequest | null): void {
  unlockRequest = request;
  for (const listener of unlockListeners) listener();
}

function subscribeToUnlock(listener: () => void): () => void {
  unlockListeners.add(listener);
  return () => unlockListeners.delete(listener);
}

const getUnlockRequest = () => unlockRequest;
const clearUnlockRequest = () => askToUnlock(null);

/** The gate unlock that a notification asked about, for the app to confirm. */
export function usePendingGateUnlock(): { request: GateUnlockRequest | null; clear(): void } {
  const request = useSyncExternalStore(subscribeToUnlock, getUnlockRequest);
  return { request, clear: clearUnlockRequest };
}

/** For buttons that leave the app closed. The session may not have been read yet. */
async function sendQuietly(send: () => Promise<unknown>): Promise<void> {
  try {
    if (!getConnection().token) await loadSession();
    await send();
  } catch (err) {
    console.warn("could not act on the notification", err);
  }
}

export function handleNotificationAction(
  actionIdentifier: string | undefined,
  data: unknown,
): void {
  const action = resolveNotificationAction(actionIdentifier, data);
  switch (action.kind) {
    case "navigate":
      waitingPage = action.target;
      openWaitingPage();
      return;
    case "confirm-gate-unlock": {
      const { kind: _, ...request } = action;
      askToUnlock(request);
      return;
    }
    case "snooze": {
      const { alertId, scope, durationMinutes } = action;
      void sendQuietly(() => alertsApi.snooze(alertId, { scope, durationMinutes }));
      return;
    }
    case "dismiss":
      void sendQuietly(() => alertsApi.dismiss(action.id));
      return;
  }
}

/** The listener and the last response can both report the same touch. */
const handled = new Set<string>();

function handleResponse(response: NotificationsModule.NotificationResponse): void {
  const { identifier, content } = response.notification.request;
  const key = `${identifier}\n${response.actionIdentifier}`;
  loadNotifications().clearLastNotificationResponse();
  if (handled.has(key)) return;
  handled.add(key);
  handleNotificationAction(response.actionIdentifier, content.data);
}

// On load, as the touch that started the app arrives before anything has mounted.
if (isSupported) loadNotifications().addNotificationResponseReceivedListener(handleResponse);

// Notifications that the app drew itself report their touches here instead. Listening first, and
// then asking for the touch that came earlier, hears each of them once.
if (isAndroidNativeFcmAvailable()) {
  addAndroidNotificationActionListener(({ actionIdentifier, data }) =>
    handleNotificationAction(actionIdentifier, data),
  );
  consumePendingAndroidAction()
    .then((action) => {
      if (action) handleNotificationAction(action.actionIdentifier, action.data);
    })
    .catch((err: unknown) => console.warn("could not read the opened notification", err));
}

/** The buttons under a notification, by the `categoryId` of the push. */
async function registerCategories(): Promise<void> {
  const Notifications = loadNotifications();
  const opens = { opensAppToForeground: true };
  const staysClosed = { opensAppToForeground: false };
  const watchLive = {
    identifier: PUSH_ACTIONS.watchLive,
    buttonTitle: "Watch Live",
    options: opens,
  };
  const viewEvent = {
    identifier: PUSH_ACTIONS.viewEvent,
    buttonTitle: "View Event",
    options: opens,
  };
  const snooze = {
    identifier: PUSH_ACTIONS.snooze15m,
    buttonTitle: "Snooze 15m",
    options: staysClosed,
  };
  const unlockGate = {
    identifier: PUSH_ACTIONS.unlockGate,
    buttonTitle: "Unlock Gate",
    options: { ...opens, isAuthenticationRequired: true },
  };
  const dismiss = {
    identifier: PUSH_ACTIONS.dismiss,
    buttonTitle: "Dismiss",
    options: staysClosed,
  };
  const categories = [
    [PUSH_CATEGORIES.doorbell, [watchLive, snooze]],
    [PUSH_CATEGORIES.doorbellGate, [watchLive, snooze, unlockGate]],
    [PUSH_CATEGORIES.person, [viewEvent, snooze]],
    [PUSH_CATEGORIES.hubAlert, [dismiss]],
  ] as const;
  // One at a time: calls that overlap can overwrite each other's categories on iOS.
  for (const [identifier, actions] of categories) {
    await Notifications.setNotificationCategoryAsync(identifier, [...actions]);
  }
}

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
  // Tells the hub to send Android nothing but data, for the app to draw.
  const drawsItsOwn = isAndroidNativeFcmAvailable();
  const { snapshotToken } = await devicesApi.registerPushToken(
    token,
    platform,
    Constants.deviceName?.trim().slice(0, 120),
    platform === "ios"
      ? ["actions-v1"]
      : drawsItsOwn
        ? ["android-native-fcm", "actions-v1"]
        : undefined,
  );
  // The answer to a session that has since ended or moved to another hub is not kept.
  if (snapshotToken && getConnection().token === session) {
    await savePushPreviewCredential(snapshotToken);
  }
}

/** Registers this device for the signed-in user, and acts on touched notifications. */
export function usePushNotifications(): void {
  useEffect(() => {
    canOpen = true;
    // After this commit's effects, so that the navigator behind the sign-in has mounted.
    const opening = setTimeout(openWaitingPage);
    return () => {
      canOpen = false;
      clearTimeout(opening);
    };
  }, []);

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

    // Where the app draws the notifications, it draws their buttons too.
    const categories = isAndroidNativeFcmAvailable() ? Promise.resolve() : registerCategories();
    registering = categories
      .catch((err: unknown) => console.warn("could not set up the notification buttons", err))
      .then(() => register(() => current))
      .catch((err: unknown) => {
        console.warn("could not register for push notifications", err);
      });

    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response && current) handleResponse(response);
      })
      .catch((err: unknown) => console.warn("could not read the opened notification", err));

    return () => {
      current = false;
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
  // Nothing that was asked of this user waits for the next one.
  waitingPage = null;
  clearUnlockRequest();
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
