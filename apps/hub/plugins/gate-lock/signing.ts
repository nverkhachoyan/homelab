import crypto from "node:crypto";
import type { LockAction } from "./types.js";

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
  return { ...command, signature: crypto.createHmac("sha256", secret).update(text).digest("hex") };
}
