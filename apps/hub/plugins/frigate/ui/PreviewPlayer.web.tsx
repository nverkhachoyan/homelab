import { useEffect, useRef } from "react";
import type { PreviewPlayerProps } from "./player";

/** Shows single pictures of a small video, which is much faster than asking for each of them. */
export function PreviewPlayer({ source, position, onReady }: PreviewPlayerProps) {
  const video = useRef<HTMLVideoElement>(null);
  const wanted = useRef(position);
  wanted.current = position;

  // Browsers drop a seek when the next one arrives, so each has to finish first.
  const follow = () => {
    const element = video.current;
    if (!element || element.seeking || element.readyState < 1) return;
    if (Math.abs(element.currentTime - wanted.current) >= 1) element.currentTime = wanted.current;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new position has to be followed
  useEffect(follow, [position]);

  return (
    <video
      ref={video}
      src={source.uri}
      aria-hidden
      muted
      playsInline
      preload="auto"
      onLoadedMetadata={follow}
      onLoadedData={onReady}
      onSeeked={follow}
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        objectFit: "contain",
      }}
    />
  );
}
