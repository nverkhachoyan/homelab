import { useEffect, useState } from "react";
import { Image, StyleSheet } from "react-native";
import { mediaSource } from "./api";

export interface StillImageProps {
  /** Nothing is loaded while this is null, and the last picture stays. */
  path: string | null;
  label: string;
  resizeMode?: "contain" | "cover";
  onLoad?(): void;
  onError?(): void;
}

/** Keeps the last picture until the next one has loaded, and never loads two at a time. */
export function StillImage({
  path,
  label,
  resizeMode = "contain",
  onLoad,
  onError,
}: StillImageProps) {
  const [shown, setShown] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(path);
  const [finished, setFinished] = useState<string | null>(null);

  useEffect(() => {
    if (pending === null && path !== finished) setPending(path);
  }, [path, pending, finished]);

  const settle = (loaded: boolean) => {
    if (loaded) setShown(pending);
    setFinished(pending);
    setPending(null);
    (loaded ? onLoad : onError)?.();
  };

  return [shown, pending]
    .filter((image) => image !== null)
    .map((image) => (
      <Image
        key={image}
        source={mediaSource(image)}
        alt={label}
        aria-label={label}
        resizeMode={resizeMode}
        fadeDuration={0}
        onLoad={() => image === pending && settle(true)}
        onError={() => image === pending && settle(false)}
        style={StyleSheet.absoluteFill}
      />
    ));
}
