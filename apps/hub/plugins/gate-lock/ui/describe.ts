import type { LockStatus } from "../types.js";

export interface LockDescription {
  text: string;
  tone: "ok" | "warn" | "muted";
}

export function describeLock({ bridgeOnline, reachable, locked }: LockStatus): LockDescription {
  if (!bridgeOnline) return { text: "Offline", tone: "muted" };
  if (reachable === null) return { text: "Checking", tone: "muted" };
  if (!reachable) return { text: "Out of reach", tone: "warn" };
  if (locked === null) return { text: "Unknown", tone: "muted" };
  return locked ? { text: "Locked", tone: "ok" } : { text: "Unlocked", tone: "warn" };
}
