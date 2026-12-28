import type { RtcEngine } from "./rtc";

/** go2rtc finds the way back by itself, so there is no need to wait for every candidate. */
const ICE_GATHER_MS = 250;
const CONNECT_TIMEOUT_MS = 12_000;
const CHECK_MS = 2_000;
/** Checks in a row without a new frame before the picture counts as frozen. */
const MAX_FROZEN_CHECKS = 3;
const MAX_EMPTY_CHECKS = 6;

/** Sends an offer to the hub and resolves with the answer. */
export type Signal = (sdp: string) => Promise<string>;

export interface Connection {
  close(): void;
}

function gatherCandidates(peer: RTCPeerConnection): Promise<void> {
  if (peer.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      peer.removeEventListener("icegatheringstatechange", onChange);
      resolve();
    };
    const onChange = () => {
      if (peer.iceGatheringState === "complete") finish();
    };
    const timer = setTimeout(finish, ICE_GATHER_MS);
    peer.addEventListener("icegatheringstatechange", onChange);
  });
}

async function negotiate(
  peer: RTCPeerConnection,
  signal: Signal,
  isClosed: () => boolean,
): Promise<void> {
  // React Native needs an argument here.
  const offer = await peer.createOffer({});
  if (isClosed()) return;
  await peer.setLocalDescription(offer);
  await gatherCandidates(peer);
  if (isClosed()) return;
  const answer = await signal(peer.localDescription?.sdp ?? offer.sdp ?? "");
  if (isClosed()) return;
  await peer.setRemoteDescription({ type: "answer", sdp: answer });
}

/** Calls `onEnd` once, when the connection fails, breaks off or takes too long. */
function superviseConnection(peer: RTCPeerConnection, onConnected: () => void, onEnd: () => void) {
  const timer = setTimeout(onEnd, CONNECT_TIMEOUT_MS);
  const onChange = () => {
    if (peer.connectionState === "connected") {
      clearTimeout(timer);
      onConnected();
    }
    if (peer.connectionState === "failed" || peer.connectionState === "closed") onEnd();
  };
  peer.addEventListener("connectionstatechange", onChange);
  return () => {
    clearTimeout(timer);
    peer.removeEventListener("connectionstatechange", onChange);
  };
}

async function countFrames(peer: RTCPeerConnection): Promise<number> {
  let frames = 0;
  (await peer.getStats()).forEach((stat: { type: string; framesDecoded?: number }) => {
    if (stat.type === "inbound-rtp") frames += stat.framesDecoded ?? 0;
  });
  return frames;
}

/** Calls `onFrozen` when no picture arrives any more, which a camera that is off causes. */
function watchFrames(peer: RTCPeerConnection, onFrozen: () => void): () => void {
  let last = -1;
  let frozenChecks = 0;
  const timer = setInterval(() => {
    countFrames(peer).then(
      (frames) => {
        frozenChecks = frames === last ? frozenChecks + 1 : 0;
        last = frames;
        if (frozenChecks >= (frames > 0 ? MAX_FROZEN_CHECKS : MAX_EMPTY_CHECKS)) onFrozen();
      },
      () => {},
    );
  }, CHECK_MS);
  return () => clearInterval(timer);
}

export interface WatchOptions {
  signal: Signal;
  onStream(stream: MediaStream, hasSound: boolean): void;
  onLost(): void;
}

/** Only ever receives: the hub refuses offers at this address that could send something. */
export function watchCamera(
  rtc: RtcEngine,
  { signal, onStream, onLost }: WatchOptions,
): Connection {
  const peer = rtc.createPeer();
  const stream = rtc.createStream();
  let closed = false;
  const lose = () => {
    if (!closed) onLost();
  };
  const cleanups = [superviseConnection(peer, () => {}, lose), watchFrames(peer, lose)];

  peer.addTransceiver("video", { direction: "recvonly" });
  peer.addTransceiver("audio", { direction: "recvonly" });
  peer.addEventListener("track", ({ track }) => {
    if (closed || !track) return;
    stream.addTrack(track);
    if (stream.getVideoTracks().length > 0) onStream(stream, stream.getAudioTracks().length > 0);
  });
  negotiate(peer, signal, () => closed).catch(lose);

  return {
    close() {
      if (closed) return;
      closed = true;
      for (const cleanup of cleanups) cleanup();
      rtc.release(stream);
      peer.close();
    },
  };
}

export interface TalkOptions {
  signal: Signal;
  onConnected(): void;
  onLost(): void;
}

/**
 * Sends the microphone. go2rtc would take a peer that only sends as a source of the camera's
 * stream, so this one asks for sound as well, which stays silent as the other connection plays it.
 */
export function talkToCamera(
  rtc: RtcEngine,
  microphone: MediaStream,
  { signal, onConnected, onLost }: TalkOptions,
): Connection {
  const peer = rtc.createPeer();
  let closed = false;
  const lose = () => {
    if (!closed) onLost();
  };
  const stopSupervising = superviseConnection(peer, onConnected, lose);
  for (const track of microphone.getAudioTracks()) {
    peer.addTransceiver(track, { direction: "sendrecv", streams: [microphone] });
  }
  peer.addEventListener("track", ({ track }) => {
    if (track) track.enabled = false;
  });
  negotiate(peer, signal, () => closed).catch(lose);

  return {
    close() {
      if (closed) return;
      closed = true;
      stopSupervising();
      peer.close();
    },
  };
}
