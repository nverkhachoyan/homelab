import { useEffect, useState } from "react";
import { useIsActive } from "../../../client/sdk";
import { StillImage, type StillImageProps } from "./StillImage";

const RETRY_MS = 5_000;

interface LatestFrameProps {
  camera: string;
  label: string;
  /** How long to wait before the next picture, or null to stay with this one. */
  intervalMs: number | null;
  resizeMode?: StillImageProps["resizeMode"];
  onSettled?(loaded: boolean): void;
}

/** The newest still image that Frigate has. */
export function LatestFrame({
  camera,
  label,
  intervalMs,
  resizeMode,
  onSettled,
}: LatestFrameProps) {
  const active = useIsActive();
  const [time, setTime] = useState(Date.now);
  const [settled, setSettled] = useState<{ loaded: boolean } | null>(null);

  useEffect(() => {
    if (!active || !settled || (settled.loaded && intervalMs === null)) return;
    const wait = settled.loaded ? (intervalMs ?? 0) : Math.max(RETRY_MS, intervalMs ?? 0);
    const timer = setTimeout(() => {
      setSettled(null);
      setTime(Date.now());
    }, wait);
    return () => clearTimeout(timer);
  }, [active, settled, intervalMs]);

  const settle = (loaded: boolean) => {
    setSettled({ loaded });
    onSettled?.(loaded);
  };
  return (
    <StillImage
      path={`cameras/${camera}/latest?t=${time}`}
      label={label}
      resizeMode={resizeMode}
      onLoad={() => settle(true)}
      onError={() => settle(false)}
    />
  );
}
