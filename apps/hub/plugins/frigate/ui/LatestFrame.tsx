import { useEffect, useState } from "react";
import { Image, StyleSheet } from "react-native";
import { useIsActive } from "../../../client/sdk";
import { mediaSource } from "./api";
import { LoadingOverlay, MessageOverlay } from "./Frame";

const RETRY_MS = 5_000;

interface LatestFrameProps {
  camera: string;
  label: string;
  intervalMs: number;
  /** Fetches a new frame whenever it changes. */
  refreshCount: number;
}

/** Keeps the last frame on screen until the next one has loaded. */
export function LatestFrame({ camera, label, intervalMs, refreshCount }: LatestFrameProps) {
  const active = useIsActive();
  const [shown, setShown] = useState<number | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new count asks for a new frame
  useEffect(() => {
    if (active) setPending(Date.now());
  }, [active, refreshCount]);

  useEffect(() => {
    if (!active || pending !== null) return;
    const timer = setTimeout(
      () => setPending(Date.now()),
      failed ? Math.max(RETRY_MS, intervalMs) : intervalMs,
    );
    return () => clearTimeout(timer);
  }, [active, pending, failed, intervalMs]);

  const frames = [shown, pending].filter((frame) => frame !== null);
  return (
    <>
      {frames.map((frame) => (
        <Image
          key={frame}
          source={mediaSource(`cameras/${camera}/latest?t=${frame}`)}
          alt={label}
          aria-label={label}
          resizeMode="contain"
          fadeDuration={0}
          onLoad={() => {
            if (frame !== pending) return;
            setShown(frame);
            setPending(null);
            setFailed(false);
          }}
          onError={() => {
            if (frame !== pending) return;
            setPending(null);
            setFailed(true);
          }}
          style={StyleSheet.absoluteFill}
        />
      ))}
      {shown === null && !failed && <LoadingOverlay />}
      {failed && (
        <MessageOverlay
          message="The camera image could not be loaded."
          onRetry={() => setPending(Date.now())}
        />
      )}
    </>
  );
}
