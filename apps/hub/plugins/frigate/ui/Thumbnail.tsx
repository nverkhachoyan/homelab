import { type ReactNode, useEffect, useState } from "react";
import { Image, StyleSheet } from "react-native";
import { mediaSource } from "./api";

/** Few, as the picture may also be gone for good. */
const RETRY_DELAYS_MS = [3_000, 10_000, 30_000];

interface ThumbnailProps {
  path: string | null;
  /** Shown while there is no picture. */
  fallback?: ReactNode;
}

/** A picture of an event, which is asked for again after a lost connection. */
export function Thumbnail({ path, fallback = null }: ThumbnailProps) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const delay = RETRY_DELAYS_MS[attempt];
    if (!failed || delay === undefined) return;
    const timer = setTimeout(() => {
      setFailed(false);
      setAttempt(attempt + 1);
    }, delay);
    return () => clearTimeout(timer);
  }, [failed, attempt]);

  if (!path || failed) return fallback;
  return (
    <Image
      key={attempt}
      source={mediaSource(path)}
      resizeMode="cover"
      fadeDuration={0}
      onError={() => setFailed(true)}
      style={StyleSheet.absoluteFill}
    />
  );
}
