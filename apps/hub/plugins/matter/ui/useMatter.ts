import { useEffect, useState } from "react";
import { usePolling } from "../../../client/sdk";
import type { LightStatus, ScheduledBlinds } from "../types.js";
import { getOverview, PLUGIN_ID } from "./api";

const IDLE_POLL_MS = 60_000;
const MOVING_POLL_MS = 2_000;

const replace = <T extends { id: string }>(items: T[], changed: T) =>
  items.map((item) => (item.id === changed.id ? changed : item));

/** All lights and blinds, asked for more often while something moves. */
export function useMatter() {
  const [isMoving, setIsMoving] = useState(false);
  const polled = usePolling(getOverview, isMoving ? MOVING_POLL_MS : IDLE_POLL_MS, {
    topic: PLUGIN_ID,
  });
  const { data, error, setData } = polled;
  useEffect(() => setIsMoving(data?.blinds.some(({ moving }) => moving) ?? false), [data]);

  return {
    polled,
    data,
    error,
    updateLight: (changed: LightStatus) =>
      setData((prev) => prev && { ...prev, lights: replace(prev.lights, changed) }),
    updateBlinds: (changed: ScheduledBlinds) =>
      setData((prev) => prev && { ...prev, blinds: replace(prev.blinds, changed) }),
  };
}
