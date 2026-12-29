import crypto from "node:crypto";
import type { Store } from "../../server/sdk.js";

const MAX_FAILURES = 5;
const LOCKOUT_MS = 15 * 60_000;

export interface PasscodeFailures {
  count: number;
  blockedUntil: number;
}

/** "blocking" is the wrong guess that starts a pause, and "blocked" any attempt during it. */
export type PasscodeCheck = "ok" | "wrong" | "blocking" | "blocked";

/** Checks the unlock passcode. Failures are kept on disk, so a restart does not allow more guesses. */
export class Passcode {
  constructor(
    private readonly expected: string,
    private readonly store: Store<PasscodeFailures>,
    private readonly now: () => number = Date.now,
  ) {}

  check(candidate: string): PasscodeCheck {
    const { count, blockedUntil } = this.store.read() ?? { count: 0, blockedUntil: 0 };
    if (this.now() < blockedUntil) return "blocked";
    if (this.matches(candidate)) {
      if (count > 0) this.store.write({ count: 0, blockedUntil: 0 });
      return "ok";
    }
    const isLast = count + 1 >= MAX_FAILURES;
    this.store.write(
      isLast
        ? { count: 0, blockedUntil: this.now() + LOCKOUT_MS }
        : { count: count + 1, blockedUntil: 0 },
    );
    return isLast ? "blocking" : "wrong";
  }

  private matches(candidate: string): boolean {
    const digest = (text: string) => crypto.createHash("sha256").update(text).digest();
    return crypto.timingSafeEqual(digest(candidate), digest(this.expected));
  }
}
