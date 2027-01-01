import type { DiffuserAction, DiffuserCommandRequest } from "./messages.js";

const ACTIONS: readonly DiffuserAction[] = ["on", "off", "burst", "refresh", "configure"];

function parseCommand(payload: Buffer): DiffuserCommandRequest | null {
  try {
    const parsed = JSON.parse(payload.toString("utf8")) as DiffuserCommandRequest | null;
    return parsed && ACTIONS.includes(parsed.action) ? parsed : null;
  } catch {
    return null;
  }
}

export function createCommandListener(
  commandTopic: string,
  run: (command: DiffuserCommandRequest) => void,
) {
  return (topic: string, payload: Buffer, { retain }: { retain: boolean }): void => {
    if (topic !== commandTopic) return;
    // The broker sends a retained command again on every reconnect.
    if (retain) {
      console.warn("[ble-bridge] ignored a retained command");
      return;
    }
    const command = parseCommand(payload);
    if (!command) {
      console.warn("[ble-bridge] ignored an invalid command");
      return;
    }
    run(command);
  };
}
