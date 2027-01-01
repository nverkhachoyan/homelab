import crypto from "node:crypto";
import type { CommandResult, LockAction, LockState } from "./types.js";

export interface SignedCommand {
  id: string;
  action: LockAction;
  /** Milliseconds since 1970. The bridge refuses the command after this. */
  expiresAt: number;
  signature: string;
}

/**
 * Other devices share the MQTT broker, so the bridge acts only on commands signed with a secret that
 * the hub and the bridge know. `bridge/gate_lock.py` checks the same text.
 */
export function signCommand(
  secret: string,
  command: Omit<SignedCommand, "signature">,
): SignedCommand {
  const text = `${command.id}.${command.action}.${command.expiresAt}`;
  return { ...command, signature: hmac(secret, text) };
}

/**
 * The bridge signs what it reports with the same secret. `sign_report` in `bridge/gate_lock.py` builds
 * the same text. Its prefix and the list keep it from ever being the text of a command.
 */
export function signState(secret: string, state: LockState): string {
  const { reachable, locked, batteryPercent, checkedAt } = state;
  return hmac(secret, `state:${JSON.stringify([reachable, locked, batteryPercent, checkedAt])}`);
}

export function signResult(secret: string, result: CommandResult): string {
  const { id, ok, error = null, uncertain = null } = result;
  return hmac(secret, `result:${JSON.stringify([id, ok, error, uncertain])}`);
}

export function isSameSignature(expected: string, actual: string): boolean {
  const [a, b] = [Buffer.from(expected), Buffer.from(actual)];
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function hmac(secret: string, text: string): string {
  return crypto.createHmac("sha256", secret).update(text).digest("hex");
}
