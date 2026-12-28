import { type ComponentType, createElement } from "react";
import { NativeModules, StyleSheet } from "react-native";

type WebRtc = typeof import("react-native-webrtc");

export interface PictureProps {
  stream: MediaStream;
  label: string;
  /** Whether to play the sound, where the picture is what plays it. */
  sound: boolean;
  /** Called once there is something to see. Until then the view is black. */
  onPicture?(): void;
}

export interface RtcEngine {
  createPeer(): RTCPeerConnection;
  createStream(): MediaStream;
  openMicrophone(): Promise<MediaStream>;
  /** Lets go of the camera's picture or of the microphone. */
  release(stream: MediaStream): void;
  Picture: ComponentType<PictureProps>;
}

export class MicrophoneDenied extends Error {}

export const ICE_SERVERS = [{ urls: "stun:stun.l.google.com:19302" }];

let engine: RtcEngine | null | undefined;

function createEngine(webrtc: WebRtc): RtcEngine {
  const { mediaDevices, MediaStream: NativeStream, RTCPeerConnection: Peer, RTCView } = webrtc;
  type Native = InstanceType<typeof NativeStream>;
  const native = (stream: MediaStream) => stream as unknown as Native;

  return {
    createPeer: () => new Peer({ iceServers: ICE_SERVERS }) as unknown as RTCPeerConnection,
    createStream: () => new NativeStream() as unknown as MediaStream,
    async openMicrophone() {
      try {
        const constraints = { audio: true, video: false };
        return (await mediaDevices.getUserMedia(constraints)) as unknown as MediaStream;
      } catch (err) {
        // The library's errors do not extend Error.
        if ((err as { name?: string }).name === "SecurityError") throw new MicrophoneDenied();
        throw err;
      }
    },
    release(stream) {
      for (const track of native(stream).getTracks()) track.stop();
      native(stream).release();
    },
    Picture: ({ stream, label, onPicture }) =>
      createElement(RTCView, {
        streamURL: native(stream).toURL(),
        objectFit: "contain",
        "aria-label": label,
        onDimensionsChange: ({ nativeEvent: { width, height } }) => {
          if (width > 0 && height > 0) onPicture?.();
        },
        style: StyleSheet.absoluteFill,
      }),
  };
}

/** Null where WebRTC is missing, as in Expo Go, which would crash if it were loaded. */
export function getRtc(): RtcEngine | null {
  engine ??= NativeModules.WebRTCModule
    ? createEngine(require("react-native-webrtc") as WebRtc)
    : null;
  return engine;
}
