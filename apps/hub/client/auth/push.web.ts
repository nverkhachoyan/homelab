export function usePushNotifications(): void {}

/** Browsers get no notifications from the hub. */
export function usePushBlocked(): boolean {
  return false;
}

export async function unregisterPush(): Promise<void> {}
