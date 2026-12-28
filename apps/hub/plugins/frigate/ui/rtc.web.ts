import { type CSSProperties, createElement, useEffect, useRef } from "react";
import type { PictureProps, RtcEngine } from "./rtc";

export type { PictureProps, RtcEngine };

export class MicrophoneDenied extends Error {}

const FILL: CSSProperties = {
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  objectFit: "contain",
};

function Picture({ stream, label, sound, onPicture }: PictureProps) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.srcObject = stream;
    video.play().catch(() => {});
    return () => {
      video.srcObject = null;
    };
  }, [stream]);
  return createElement("video", {
    ref,
    "aria-label": label,
    autoPlay: true,
    playsInline: true,
    muted: !sound,
    onLoadedData: onPicture,
    style: FILL,
  });
}

const engine: RtcEngine = {
  createPeer: () =>
    new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] }),
  createStream: () => new MediaStream(),
  async openMicrophone() {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        throw new MicrophoneDenied();
      }
      throw err;
    }
  },
  release(stream) {
    for (const track of stream.getTracks()) track.stop();
  },
  Picture,
};

export function getRtc(): RtcEngine | null {
  return typeof RTCPeerConnection === "undefined" ? null : engine;
}
