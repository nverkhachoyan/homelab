import assert from "node:assert/strict";
import { test } from "node:test";
import { offersToSend, offersToTalk } from "./sdp.js";

const SESSION = ["v=0", "o=- 1 1 IN IP4 0.0.0.0", "s=-", "t=0 0"];
const AUDIO = "m=audio 9 UDP/TLS/RTP/SAVPF 111";
const VIDEO = "m=video 9 UDP/TLS/RTP/SAVPF 96";
const offer = (...lines: string[]) => [...SESSION, ...lines, ""].join("\r\n");

test("offers that only receive do not send", () => {
  for (const sdp of [
    offer(),
    offer(VIDEO, "a=recvonly", AUDIO, "a=mid:1", "a=recvonly"),
    offer(VIDEO, "a=recvonly", AUDIO, "a=inactive"),
    offer(VIDEO, "a=recvonly", "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "a=mid:1"),
    offer(VIDEO, "a=recvonly").replaceAll("\r\n", "\n"),
  ]) {
    assert.equal(offersToSend(sdp), false, sdp);
  }
});

test("offers that send, or do not say, count as sending", () => {
  for (const sdp of [
    offer(AUDIO, "a=sendrecv"),
    offer(AUDIO, "a=sendonly"),
    offer(VIDEO, "a=recvonly", AUDIO, "a=sendonly"),
    offer(VIDEO, "a=sendrecv", AUDIO, "a=recvonly"),
    offer(AUDIO),
    offer(VIDEO, "a=recvonly", AUDIO, "a=mid:1"),
    offer(AUDIO, VIDEO, "a=recvonly"),
    offer("a=recvonly", AUDIO),
  ]) {
    assert.equal(offersToSend(sdp), true, sdp);
  }
});

test("a direction cannot be hidden from the check", () => {
  for (const line of ["a=sendrecv:x", "a=sendonly ", " a=sendrecv", "a=SendOnly", "a= sendonly"]) {
    assert.equal(offersToSend(offer(AUDIO, line, "a=recvonly")), true, line);
  }
  assert.equal(offersToSend(offer(AUDIO, "a=recvonly:x")), true);
  assert.equal(offersToSend(offer(VIDEO, "a=recvonly", " m=audio 9 RTP 0")), true);
  assert.equal(offersToSend(offer(AUDIO, "a=sendonly").replaceAll("\r\n", "\r")), true);
});

test("talking takes sound in both directions, and nothing else", () => {
  assert.equal(offersToTalk(offer(AUDIO, "a=mid:0", "a=sendrecv")), true);
  for (const sdp of [
    offer(),
    offer(AUDIO, "a=sendonly"),
    offer(AUDIO, "a=recvonly"),
    offer(AUDIO, "a=sendrecv:x"),
    offer(AUDIO),
    offer(VIDEO, "a=sendrecv"),
    offer(AUDIO, "a=sendrecv", VIDEO, "a=recvonly"),
    offer(AUDIO, "a=sendrecv", AUDIO, "a=sendonly"),
    offer("a=sendrecv", AUDIO),
  ]) {
    assert.equal(offersToTalk(sdp), false, sdp);
  }
});
