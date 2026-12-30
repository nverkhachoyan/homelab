import { useEffect } from "react";
import { useCanControl, useChange, useIsConnected, useNow, usePolling } from "../../../client/sdk";
import type { DiffuserAction, DiffuserOverview } from "../types.js";
import { getOverview, PLUGIN_ID, sendCommand } from "./api";

const REFRESH_MS = 60_000;
const END_GRACE_MS = 2_000;
const CONFIRM_POLL_MS = 2_000;
const CONFIRM_TIMEOUT_MS = 150_000;

const FAILURES: Record<DiffuserAction, string> = {
  on: "It didn't turn on",
  off: "It didn't turn off",
  burst: "It didn't spray",
  refresh: "No answer",
};

/** Waits until the diffuser itself says that it has done it. */
async function confirm(id: string, refresh: () => Promise<DiffuserOverview | null>): Promise<void> {
  const deadline = Date.now() + CONFIRM_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, CONFIRM_POLL_MS));
    const result = (await refresh())?.diffuser.lastCommand;
    if (result?.id !== id) continue;
    if (!result.ok) throw new Error(result.error ?? "The diffuser command failed");
    return;
  }
  throw new Error("The diffuser did not confirm the command");
}

export type DiffuserControl = ReturnType<typeof useDiffuser>;

export function useDiffuser() {
  const polled = usePolling(getOverview, REFRESH_MS, { topic: PLUGIN_ID });
  const { busy, failure, run } = useChange();
  const canControl = useCanControl(PLUGIN_ID);
  const isConnected = useIsConnected();
  const { data, refresh } = polled;

  const diffuser = data?.diffuser;
  const endsAt = diffuser?.burstActive && diffuser.burstEndsAt;
  const sprayEndsAt = endsAt ? Date.parse(endsAt) : null;
  const now = useNow(sprayEndsAt !== null);
  // Phones ask only now and then, and would show the last second for up to a minute.
  useEffect(() => {
    if (sprayEndsAt === null) return;
    const wait = sprayEndsAt - Date.now() + END_GRACE_MS;
    if (wait < 0) return;
    const timer = setTimeout(() => void refresh(), wait);
    return () => clearTimeout(timer);
  }, [sprayEndsAt, refresh]);
  const isReachable = Boolean(diffuser?.bridgeOnline && diffuser.online);

  const send = (action: DiffuserAction) =>
    run(async () => {
      const durationSeconds = action === "burst" ? data?.automation.burstSeconds : undefined;
      const { id } = await sendCommand({ action, durationSeconds });
      await confirm(id, refresh);
    }, FAILURES[action]);

  return {
    polled,
    data,
    isReachable,
    /** How much longer it sprays, or null if it does not. */
    sprayLeftMs: sprayEndsAt === null || !isReachable ? null : Math.max(0, sprayEndsAt - now),
    canControl,
    isConnected,
    busy,
    failure,
    send,
    /** Asks the diffuser itself where that is possible, and otherwise only the hub. */
    tryAgain: () => (diffuser?.bridgeOnline && canControl ? send("refresh") : void refresh()),
  };
}
