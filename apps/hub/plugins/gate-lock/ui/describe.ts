import type { LockAction, LockStatus } from "../types.js";

/** After this long the gate may well have been used, so a reading only says how it was. */
export const FRESH_MS = 2 * 60_000;
/** The bridge stays connected for a while and notices when the lock locks itself. */
const WATCHED_MS = 45_000;

export interface GateView {
  tone: "ok" | "warn" | "muted";
  /** Decides the icon. Null when the position is not known for sure. */
  locked: boolean | null;
  busy: boolean;
  /** The command that is on its way, for people who could have sent it. */
  sending: "lock" | "unlock" | null;
  title: string;
  detail: string;
  /** What the button next to the status says, if there is one. */
  check: string | null;
  canUnlock: boolean;
  canLock: boolean;
}

export interface GateContext {
  now: number;
  /** Whether the hub answered the last time it was asked. */
  connected: boolean;
  canControl: boolean;
  userName?: string;
  timeAgo(iso: string): string;
  clockTime(iso: string): string;
}

/**
 * Counts what this device is still waiting for as running. An answer that left the hub just before
 * the command arrived would otherwise show the gate as it was.
 */
export function withSent(status: LockStatus, sent: readonly LockAction[]): LockStatus {
  const command = sent.filter((action) => action !== "refresh").at(-1);
  const running = command ?? status.running ?? sent[0] ?? null;
  return { ...status, running };
}

export function isFresh({ checkedAt }: LockStatus, now: number): boolean {
  // Counts in both directions, as a clock that is far off proves nothing either.
  return checkedAt !== null && Math.abs(now - Date.parse(checkedAt)) < FRESH_MS;
}

export function needsCheck(status: LockStatus, now: number): boolean {
  if (!status.bridgeOnline || status.running) return false;
  return status.locked === null || !status.reachable || !isFresh(status, now);
}

/** Phones have to ask for changes, which is worth doing often only while there may be some. */
export function pollInterval(status: LockStatus | null, now: number): number {
  if (status?.running) return 2_000;
  const age = status?.checkedAt ? now - Date.parse(status.checkedAt) : Number.POSITIVE_INFINITY;
  return age < WATCHED_MS || status?.unconfirmed ? 5_000 : 60_000;
}

export function describeGate(status: LockStatus, context: GateContext): GateView {
  const view = describe(status, context);
  if (context.canControl) return view;
  return { ...view, sending: null, check: null, canUnlock: false, canLock: false };
}

function describe(status: LockStatus, context: GateContext): GateView {
  const { name, bridgeOnline, reachable, locked, checkedAt, running, unconfirmed } = status;
  const { now, connected, timeAgo, clockTime } = context;
  const theGate = `the ${name.toLowerCase()}`;
  const view: GateView = {
    tone: "muted",
    locked: null,
    busy: false,
    sending: null,
    title: `${name} not known`,
    detail: "",
    check: null,
    canUnlock: false,
    canLock: false,
  };

  if (!connected) return { ...view, detail: "Can't reach home" };

  if (running === "unlock" || running === "lock") {
    return {
      ...view,
      tone: running === "unlock" ? "warn" : "muted",
      busy: true,
      sending: running,
      title: running === "unlock" ? "Unlocking…" : "Locking…",
      detail: "Up to a minute. It can't be cancelled.",
    };
  }
  const maybe = unconfirmed && `may ${unconfirmed.action === "unlock" ? "" : "not "}be`;
  const doubt = unconfirmed?.action === "unlock" ? "unlocked" : "locked";
  if (running === "refresh") {
    return {
      ...view,
      tone: maybe ? "warn" : "muted",
      busy: true,
      title: `Checking ${theGate}…`,
      detail: maybe ? `It ${maybe} ${doubt}` : "Usually takes a few seconds",
      canUnlock: !maybe,
    };
  }
  if (maybe) {
    return {
      ...view,
      tone: "warn",
      title: `${name} ${maybe} ${doubt}`,
      detail: "The lock didn't confirm. Go and look.",
      check: "Check again",
      canLock: true,
    };
  }

  const position = locked === null ? null : locked ? "locked" : "unlocked";
  if (!bridgeOnline || reachable === false) {
    return {
      ...view,
      tone: "warn",
      title: `Can't reach ${theGate}`,
      detail:
        position && checkedAt
          ? `Last seen ${position} at ${clockTime(checkedAt)}`
          : `It's not known whether it is locked`,
      check: "Try again",
    };
  }
  if (position === null || checkedAt === null) {
    return { ...view, detail: "Not checked yet", check: "Check now", canUnlock: true };
  }
  if (!isFresh(status, now)) {
    return {
      ...view,
      tone: locked ? "muted" : "warn",
      title: `Was ${position}`,
      detail: `${capitalize(timeAgo(checkedAt))}, may have changed`,
      check: "Check now",
      canUnlock: locked === true,
      canLock: !locked,
    };
  }
  return {
    ...view,
    tone: locked ? "ok" : "warn",
    locked,
    title: `${name} is ${position}`,
    detail: (!locked && describeUnlock(status, context)) || `Checked ${timeAgo(checkedAt)}`,
    canUnlock: locked === true,
    canLock: !locked,
  };
}

/** Who unlocked it, if that was recent enough to be why it is open. */
function describeUnlock(
  { lastUnlock }: LockStatus,
  { now, userName, timeAgo }: GateContext,
): string | null {
  if (!lastUnlock?.by || now - Date.parse(lastUnlock.at) > FRESH_MS) return null;
  const by = lastUnlock.by === userName ? "you" : lastUnlock.by;
  return `By ${by}, ${timeAgo(lastUnlock.at)}`;
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
