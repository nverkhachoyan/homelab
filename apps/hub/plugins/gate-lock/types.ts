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
  /** What the lock is being asked to do right now, by anyone. */
  running?: LockAction | null;
  /** The last command got no answer, and the lock has not been read since. */
  unconfirmed?: LockCommand | null;
  /** The last unlock that the hub asked for and the lock confirmed. */
  lastUnlock?: LockCommand | null;
}

export interface LockCommand {
  action: "lock" | "unlock";
  /** Null for an API token, which has no name. */
  by: string | null;
  at: string;
}

export interface CommandResult {
  id: string;
  ok: boolean;
  error?: string;
  /** The command may have reached the lock although it did not confirm it. */
  uncertain?: boolean;
}
