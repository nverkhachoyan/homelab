export type LockAction = "lock" | "unlock" | "refresh";

/** What the bridge last read from the lock. */
export interface LockState {
  /** Whether the last attempt to reach the lock worked. Null until the first attempt. */
  reachable: boolean | null;
  locked: boolean | null;
  batteryPercent: number | null;
  checkedAt: string | null;
}

export interface LockStatus extends LockState {
  name: string;
  bridgeOnline: boolean;
}

export interface CommandResult {
  id: string;
  ok: boolean;
  error?: string;
  /** The command may have reached the lock although it did not confirm it. */
  uncertain?: boolean;
}
