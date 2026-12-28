import assert from "node:assert/strict";
import { test } from "node:test";
import {
  describeLive,
  INITIAL_LIVE,
  type LiveEvent,
  type LiveState,
  liveReducer,
  retryDelay,
} from "../../plugins/frigate/ui/liveStatus.ts";
import {
  IDLE_TALK,
  isMicrophoneInUse,
  type TalkEvent,
  type TalkState,
  talkReducer,
} from "../../plugins/frigate/ui/talkStatus.ts";

const live = (...types: LiveEvent["type"][]): LiveState =>
  types.reduce((state, type) => liveReducer(state, { type }), INITIAL_LIVE);
const GOOD = { online: null, stillsWork: true };

test("a lost picture reconnects, and falls back to stills if that keeps failing", () => {
  assert.equal(describeLive(live(), GOOD), "connecting");
  assert.equal(describeLive(live("picture"), GOOD), "live");
  assert.equal(describeLive(live("picture", "lost"), GOOD), "reconnecting");
  assert.equal(describeLive(live("picture", "lost", "retry"), GOOD), "reconnecting");
  const failing = live("lost", "retry", "lost");
  assert.equal(describeLive(failing, GOOD), "stills");
  assert.equal(describeLive(failing, { online: null, stillsWork: false }), "offline");
  assert.equal(describeLive(live("lost", "retry", "lost", "retry", "picture"), GOOD), "live");
});

test("a camera that Frigate does not receive is offline", () => {
  assert.equal(describeLive(live(), { online: false, stillsWork: true }), "offline");
  assert.equal(describeLive(live("picture"), { online: false, stillsWork: true }), "live");
});

test("each retry is a new attempt, and waits longer until a connection stays up", () => {
  const twice = live("lost", "retry", "lost", "retry");
  assert.deepEqual(twice, { phase: "connecting", attempt: 2, failures: 2 });
  assert.ok(retryDelay(twice) > retryDelay(live("lost")));
  // A picture that breaks off again at once is no success.
  const flapping = live("lost", "retry", "picture", "lost");
  assert.equal(flapping.failures, 2);
  assert.equal(live("lost", "retry", "picture", "stable").failures, 0);
  assert.equal(retryDelay({ phase: "waiting", attempt: 99, failures: 99 }), 30_000);
});

test("late events of an earlier phase change nothing", () => {
  const waiting = live("lost");
  assert.equal(liveReducer(waiting, { type: "lost" }), waiting);
  assert.equal(liveReducer(waiting, { type: "picture" }), waiting);
  assert.equal(liveReducer(waiting, { type: "stable" }), waiting);
  const playing = live("picture");
  assert.equal(liveReducer(playing, { type: "retry" }), playing);
});

const talk = (...events: TalkEvent[]): TalkState => events.reduce(talkReducer, IDLE_TALK);
const START = { type: "start" } as const;
const MICROPHONE = { type: "microphone" } as const;
const CONNECTED = { type: "connected" } as const;
const STOP = { type: "stop" } as const;
const DENIED = { type: "problem", problem: "denied" } as const;

test("the microphone counts as in use from the moment it opens until talking ends", () => {
  assert.equal(isMicrophoneInUse(talk(START)), false);
  assert.equal(isMicrophoneInUse(talk(START, MICROPHONE)), true);
  assert.equal(isMicrophoneInUse(talk(START, MICROPHONE, CONNECTED)), true);
  assert.equal(isMicrophoneInUse(talk(START, MICROPHONE, CONNECTED, STOP)), false);
  assert.deepEqual(talk(START, DENIED), { phase: "idle", problem: "denied" });
  assert.deepEqual(talk(START, DENIED, START), { phase: "asking", problem: null });
});

test("nothing turns the microphone on after talking was stopped", () => {
  assert.equal(talk(START, STOP, MICROPHONE).phase, "idle");
  assert.equal(talk(START, MICROPHONE, STOP, CONNECTED).phase, "idle");
  assert.deepEqual(talk(START, STOP, DENIED), IDLE_TALK);
  assert.equal(talk(CONNECTED).phase, "idle");
});

test("coming back after a while starts over without old failures", () => {
  const away = live("lost", "retry", "lost", "reset");
  assert.deepEqual([away.phase, away.failures], ["connecting", 0]);
  assert.equal(away.attempt, 1);
  assert.equal(live("lost", "open").phase, "connecting");
  assert.equal(live("lost", "open").failures, 1);
});
