import type { GateUnlockRequest } from "../lib/push";

export function usePushNotifications(): void {}

/** Browsers get no notifications from the hub. */
export function usePushBlocked(): boolean {
  return false;
}

export function usePendingGateUnlock(): { request: GateUnlockRequest | null; clear(): void } {
  return { request: null, clear: () => {} };
}

export function handleNotificationAction(
  _actionIdentifier: string | undefined,
  _data: unknown,
): void {}

export async function unregisterPush(): Promise<void> {}
