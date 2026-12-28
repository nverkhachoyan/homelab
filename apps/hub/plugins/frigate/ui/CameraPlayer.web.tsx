import type Hls from "hls.js";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { LoadingOverlay, MessageOverlay } from "./Frame";
import { createCameraPlayer, FAILED_MESSAGE, type PlayerState } from "./player";

const HLS_TYPE = "application/vnd.apple.mpegurl";
const ICE_GATHER_TIMEOUT_MS = 800;
const WEBRTC_CONNECT_TIMEOUT_MS = 12_000;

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

function waitForIceGathering(pc: RTCPeerConnection, signal: AbortSignal): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", onState);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === "complete") finish();
    };
    const timer = setTimeout(finish, ICE_GATHER_TIMEOUT_MS);
    pc.addEventListener("icegatheringstatechange", onState);
    signal.addEventListener("abort", finish, { once: true });
  });
}

async function attachWebRtc(
  video: HTMLVideoElement,
  uri: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  onFatal: () => void,
): Promise<RTCPeerConnection> {
  const pc = new RTCPeerConnection({
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
  });
  const stream = new MediaStream();

  pc.addTransceiver("video", { direction: "recvonly" });
  pc.addTransceiver("audio", { direction: "recvonly" });

  pc.ontrack = (event) => {
    stream.addTrack(event.track);
    if (video.srcObject !== stream) video.srcObject = stream;
    void video.play().catch(() => {});
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed") onFatal();
  };
  pc.oniceconnectionstatechange = () => {
    if (pc.iceConnectionState === "failed") onFatal();
  };

  const offer = await pc.createOffer();
  if (signal.aborted) {
    pc.close();
    return pc;
  }
  await pc.setLocalDescription(offer);
  await waitForIceGathering(pc, signal);
  if (signal.aborted) {
    pc.close();
    return pc;
  }

  const sdp = pc.localDescription?.sdp ?? offer.sdp;
  if (!sdp) {
    pc.close();
    throw new Error("Missing local SDP offer");
  }

  const response = await fetch(uri, {
    method: "POST",
    credentials: "include",
    headers: {
      ...headers,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ sdp }),
    signal,
  });
  if (!response.ok) {
    pc.close();
    throw new Error(`WebRTC signaling failed (HTTP ${response.status})`);
  }

  const answer = (await response.json()) as { sdp?: string };
  if (signal.aborted) {
    pc.close();
    return pc;
  }
  if (!answer.sdp) {
    pc.close();
    throw new Error("Missing SDP answer");
  }

  await pc.setRemoteDescription({ type: "answer", sdp: answer.sdp });
  return pc;
}

export const CameraPlayer = createCameraPlayer(function WebPlayer({
  source: { uri, headers },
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
  const connectTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const headersRef = useRef(headers);
  headersRef.current = headers;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const controller = new AbortController();
    let stopped = false;
    let usesHls = false;
    let hls: Hls | undefined;
    let pc: RTCPeerConnection | undefined;

    const clearTimer = () => {
      clearTimeout(connectTimer.current);
      connectTimer.current = undefined;
    };

    const fail = () => {
      if (stopped) return;
      clearTimer();
      setState("failed");
      reportError.current?.();
    };

    const onVideoError = () => {
      if (!usesHls && kind !== "webrtc") fail();
    };
    video.addEventListener("error", onVideoError);

    const start = async () => {
      if (kind === "webrtc") {
        if (typeof RTCPeerConnection === "undefined") {
          fail();
          return;
        }
        connectTimer.current = setTimeout(fail, WEBRTC_CONNECT_TIMEOUT_MS);
        pc = await attachWebRtc(video, uri, headersRef.current, controller.signal, fail);
        return;
      }
      if (kind === "hls" && !playsHlsWell(video)) {
        hls = await attachHls(video, uri, () => stopped, fail);
        usesHls = hls !== undefined;
      } else {
        video.src = uri;
      }
      if (!stopped) await video.play().catch(() => {});
    };
    start().catch(fail);

    return () => {
      stopped = true;
      clearTimer();
      controller.abort();
      video.removeEventListener("error", onVideoError);
      pc?.close();
      hls?.destroy();
      video.pause();
      video.srcObject = null;
      video.removeAttribute("src");
      video.load();
    };
  }, [uri, kind]);

  const markReady = () => {
    clearTimeout(connectTimer.current);
    connectTimer.current = undefined;
    setState("ready");
  };

  return (
    <>
      <video
        ref={videoRef}
        aria-label={label}
        controls
        playsInline
        muted={live}
        onLoadedData={markReady}
        onPlaying={markReady}
        style={VIDEO_STYLE}
      />
      {state === "loading" && <LoadingOverlay />}
      {state === "failed" && !onError && (
        <MessageOverlay message={FAILED_MESSAGE} onRetry={onRetry} />
      )}
    </>
  );
});
