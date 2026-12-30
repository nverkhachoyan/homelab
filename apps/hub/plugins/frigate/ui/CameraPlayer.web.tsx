import type Hls from "hls.js";
import { type CSSProperties, useEffect, useImperativeHandle, useRef } from "react";
import type { CameraPlayerProps } from "./player";

const HLS_TYPE = "application/vnd.apple.mpegurl";

const VIDEO_STYLE: CSSProperties = {
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  objectFit: "contain",
};

function playsHlsWell(video: HTMLVideoElement): boolean {
  return navigator.vendor.startsWith("Apple") && video.canPlayType(HLS_TYPE) !== "";
}

async function attachHls(
  video: HTMLVideoElement,
  uri: string,
  isStopped: () => boolean,
  onFatal: () => void,
): Promise<Hls | undefined> {
  const { default: HlsPlayer } = await import("hls.js");
  if (isStopped()) return undefined;
  if (!HlsPlayer.isSupported()) {
    video.src = uri;
    return undefined;
  }
  const hls = new HlsPlayer();
  let hasRecovered = false;
  hls.on(HlsPlayer.Events.ERROR, (_, { fatal, type }) => {
    if (!fatal) return;
    if (type === HlsPlayer.ErrorTypes.MEDIA_ERROR && !hasRecovered) {
      hasRecovered = true;
      hls.recoverMediaError();
      return;
    }
    onFatal();
  });
  hls.loadSource(uri);
  hls.attachMedia(video);
  return hls;
}

/** Plays one recording. Give it another key to start over with another one. */
export function CameraPlayer({
  ref,
  source: { uri },
  kind,
  label,
  controls = false,
  paused = false,
  muted = false,
  speed = 1,
  ...callbacks
}: CameraPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const latest = useRef(callbacks);
  latest.current = callbacks;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useImperativeHandle(
    ref,
    () => ({
      seek: (position) => {
        if (videoRef.current) videoRef.current.currentTime = position;
      },
    }),
    [],
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let stopped = false;
    let hls: Hls | undefined;
    const fail = () => {
      if (!stopped) latest.current.onError?.();
    };
    const onVideoError = () => {
      if (!hls) fail();
    };
    video.addEventListener("error", onVideoError);

    const start = async () => {
      if (kind === "hls" && !playsHlsWell(video)) {
        hls = await attachHls(video, uri, () => stopped, fail);
      } else {
        video.src = uri;
      }
      if (!stopped && !pausedRef.current) await video.play().catch(() => {});
    };
    start().catch(fail);

    return () => {
      stopped = true;
      video.removeEventListener("error", onVideoError);
      hls?.destroy();
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [uri, kind]);

  useEffect(() => {
    const video = videoRef.current;
    if (paused) video?.pause();
    else video?.play().catch(() => {});
  }, [paused]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: another source starts at normal speed
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.defaultPlaybackRate = speed;
    video.playbackRate = speed;
  }, [speed, uri]);

  return (
    <video
      ref={videoRef}
      aria-label={label}
      controls={controls}
      playsInline
      muted={muted}
      onLoadedData={() => latest.current.onReady?.()}
      onTimeUpdate={({ currentTarget }) => latest.current.onTime?.(currentTarget.currentTime)}
      onWaiting={() => latest.current.onWaiting?.(true)}
      onPlaying={() => latest.current.onWaiting?.(false)}
      onEnded={() => latest.current.onEnd?.()}
      style={VIDEO_STYLE}
    />
  );
}
