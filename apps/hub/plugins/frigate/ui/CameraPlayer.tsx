import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect, useRef, useState } from "react";
import { NativeModules, StyleSheet } from "react-native";
import type { MediaStream, RTCPeerConnection, RTCView } from "react-native-webrtc";
import { LoadingOverlay, MessageOverlay } from "./Frame";
import {
  type CameraPlayerProps,
  createCameraPlayer,
  FAILED_MESSAGE,
  type PlayerState,
} from "./player";

const ICE_GATHER_TIMEOUT_MS = 800;
const WEBRTC_CONNECT_TIMEOUT_MS = 12_000;

interface WebRtcModule {
  MediaStream: typeof MediaStream;
  RTCPeerConnection: typeof RTCPeerConnection;
  RTCSessionDescription: new (init: {
    type: string;
    sdp: string;
  }) => {
    type: string;
    sdp: string;
  };
  RTCView: typeof RTCView;
}

function loadWebRtc(): WebRtcModule | null {
  // Expo Go does not link WebRTCModule; checking NativeModules avoids a hard crash before require().
  if (!NativeModules.WebRTCModule) return null;
  try {
    return require("react-native-webrtc") as WebRtcModule;
  } catch {
    return null;
  }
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

function NativeWebRtcPlayer({
  source: { uri, headers },
  label,
  onReady,
  onError,
  onRetry,
}: CameraPlayerProps & { onRetry(): void }) {
  const [state, setState] = useState<PlayerState>("loading");
  const [streamUrl, setStreamUrl] = useState<string | null>(null);
  const [hasPicture, setHasPicture] = useState(false);
  const reportError = useRef(onError);
  reportError.current = onError;
  const headersRef = useRef(headers);
  headersRef.current = headers;
  const webrtc = useRef<WebRtcModule | null | undefined>(undefined);
  if (webrtc.current === undefined) webrtc.current = loadWebRtc();

  useEffect(() => {
    const mod = webrtc.current;
    if (!mod) {
      setState("failed");
      reportError.current?.();
      return;
    }

    const controller = new AbortController();
    let stopped = false;
    let pc: RTCPeerConnection | undefined;
    let remoteStream: MediaStream | undefined;

    const connectTimer = setTimeout(() => {
      if (!stopped) fail();
    }, WEBRTC_CONNECT_TIMEOUT_MS);

    const clearTimer = () => clearTimeout(connectTimer);

    const fail = () => {
      if (stopped) return;
      clearTimer();
      setState("failed");
      reportError.current?.();
    };

    const start = async () => {
      const peer = new mod.RTCPeerConnection({
        iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
      });
      pc = peer;
      const stream = new mod.MediaStream();
      remoteStream = stream;

      peer.addTransceiver("video", { direction: "recvonly" });
      peer.addTransceiver("audio", { direction: "recvonly" });

      peer.addEventListener("track", (event) => {
        if (stopped || !event.track) return;
        stream.addTrack(event.track);
        clearTimer();
        setStreamUrl(stream.toURL());
        setState("ready");
      });

      peer.addEventListener("connectionstatechange", () => {
        if (peer.connectionState === "failed") fail();
      });
      peer.addEventListener("iceconnectionstatechange", () => {
        if (peer.iceConnectionState === "failed") fail();
      });

      const offer = (await peer.createOffer({})) as { type: string; sdp?: string };
      if (stopped) return;
      if (!offer.sdp) throw new Error("Missing local SDP offer");
      await peer.setLocalDescription({ type: offer.type, sdp: offer.sdp });
      await waitForIceGathering(peer, controller.signal);
      if (stopped) return;

      const sdp = peer.localDescription?.sdp ?? offer.sdp;

      const response = await fetch(uri, {
        method: "POST",
        headers: {
          ...headersRef.current,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ sdp }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`WebRTC signaling failed (HTTP ${response.status})`);

      const answer = (await response.json()) as { sdp?: string };
      if (stopped) return;
      if (!answer.sdp) throw new Error("Missing SDP answer");

      await peer.setRemoteDescription(
        new mod.RTCSessionDescription({ type: "answer", sdp: answer.sdp }),
      );
    };

    start().catch(fail);

    return () => {
      stopped = true;
      clearTimer();
      controller.abort();
      remoteStream?.release();
      pc?.close();
    };
  }, [uri]);

  const RtcView = webrtc.current?.RTCView;

  return (
    <>
      {streamUrl && RtcView && (
        <RtcView
          streamURL={streamUrl}
          objectFit="contain"
          aria-label={label}
          onDimensionsChange={
            onReady &&
            (({ nativeEvent: { width, height } }) => {
              if (width === 0 || height === 0) return;
              setHasPicture(true);
              onReady();
            })
          }
          // The view is black until the first frame, which would cover what is shown meanwhile.
          style={[StyleSheet.absoluteFill, onReady && !hasPicture && styles.hidden]}
        />
      )}
      {state === "loading" && !onReady && <LoadingOverlay />}
      {state === "failed" && !onError && (
        <MessageOverlay message={FAILED_MESSAGE} onRetry={onRetry} />
      )}
    </>
  );
}

function NativeVideoPlayer({
  source: { uri, headers },
  kind,
  label,
  live = false,
  onError,
  onRetry,
}: CameraPlayerProps & { onRetry(): void }) {
  const [state, setState] = useState<PlayerState>("loading");
  const reportError = useRef(onError);
  reportError.current = onError;

  const player = useVideoPlayer(
    { uri, headers, contentType: kind === "hls" ? "hls" : "progressive" },
    (created) => {
      created.muted = live;
      created.play();
    },
  );

  useEffect(() => {
    const update = (status: typeof player.status) => {
      if (status === "readyToPlay") setState("ready");
      if (status !== "error") return;
      setState("failed");
      reportError.current?.();
    };
    update(player.status);
    const subscription = player.addListener("statusChange", ({ status }) => update(status));
    return () => subscription.remove();
  }, [player]);

  return (
    <>
      <VideoView
        player={player}
        aria-label={label}
        nativeControls
        contentFit="contain"
        requiresLinearPlayback={live}
        fullscreenOptions={{ enable: true }}
        style={StyleSheet.absoluteFill}
      />
      {state === "loading" && <LoadingOverlay />}
      {state === "failed" && !onError && (
        <MessageOverlay message={FAILED_MESSAGE} onRetry={onRetry} />
      )}
    </>
  );
}

export const CameraPlayer = createCameraPlayer(function NativePlayer(props) {
  if (props.kind === "webrtc") return <NativeWebRtcPlayer {...props} />;
  return <NativeVideoPlayer {...props} />;
});

const styles = StyleSheet.create({
  hidden: { opacity: 0 },
});
