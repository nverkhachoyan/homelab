import type Hls from "hls.js";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { LoadingOverlay, MessageOverlay } from "./Frame";
import { createCameraPlayer, FAILED_MESSAGE, type PlayerState } from "./player";

const HLS_TYPE = "application/vnd.apple.mpegurl";

const VIDEO_STYLE: CSSProperties = {
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  objectFit: "contain",
};

/** Other browsers may claim to play HLS as well, but hls.js copes better with live streams. */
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

export const CameraPlayer = createCameraPlayer(function WebPlayer({
  source: { uri },
  kind,
  label,
  live = false,
  onError,
  onRetry,
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<PlayerState>("loading");
  const reportError = useRef(onError);
  reportError.current = onError;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let stopped = false;
    let usesHls = false;
    let hls: Hls | undefined;
    const fail = () => {
      if (stopped) return;
      setState("failed");
      reportError.current?.();
    };
    // hls.js reports its own errors, after trying to recover from them.
    const onVideoError = () => {
      if (!usesHls) fail();
    };
    video.addEventListener("error", onVideoError);

    const start = async () => {
      if (kind === "hls" && !playsHlsWell(video)) {
        hls = await attachHls(video, uri, () => stopped, fail);
        usesHls = hls !== undefined;
      } else {
        video.src = uri;
      }
      // Browsers may insist on a tap on the play button.
      if (!stopped) await video.play().catch(() => {});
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

  return (
    <>
      <video
        ref={videoRef}
        aria-label={label}
        controls
        playsInline
        muted={live}
        onLoadedData={() => setState("ready")}
        style={VIDEO_STYLE}
      />
      {state === "loading" && <LoadingOverlay />}
      {state === "failed" && !onError && (
        <MessageOverlay message={FAILED_MESSAGE} onRetry={onRetry} />
      )}
    </>
  );
});
