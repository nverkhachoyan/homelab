import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ActivityInput,
  type MobilePushRequest,
  type MqttMessage,
  type NotifyRequest,
  topicMatches,
} from "../../server/sdk.js";
import { describeSighting, FrigateFeed, type FrigateOptions } from "./activity.js";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0x00]);

function setup(options: Partial<FrigateOptions> = {}) {
  const handlers = new Map<string, (message: MqttMessage) => void>();
  const sent: NotifyRequest[] = [];
  const frigate = new FrigateFeed({
    topicPrefix: "frigate",
    doorbell: { camera: "doorbell", label: "doorbell", message: "Ding" },
    mqtt: { subscribe: (filter, handler) => void handlers.set(filter, handler) },
    log: console,
    notify: async (request) => void sent.push(request),
    ...options,
  });
  const receive = (topic: string, payload: Buffer, retained = false) => {
    for (const [filter, handler] of handlers) {
      if (topicMatches(filter, topic)) handler({ topic, payload, retained });
    }
  };
  return { frigate, sent, receive };
}

test("topic filters match single-level wildcards only", () => {
  assert.equal(topicMatches("frigate/+/+/snapshot", "frigate/doorbell/person/snapshot"), true);
  assert.equal(topicMatches("frigate/+/+/snapshot", "frigate/doorbell/snapshot"), false);
  assert.equal(topicMatches("frigate/events", "frigate/events"), true);
});

test("announces doorbell rings and records detections", async () => {
  const { frigate, sent, receive } = setup();
  const event = (type: string, label: string) =>
    Buffer.from(JSON.stringify({ type, after: { id: label, camera: "doorbell", label } }));
  receive("frigate/events", event("new", "person"));
  receive("frigate/events", event("update", "person"));
  receive("frigate/events", event("new", "doorbell"));
  receive("frigate/events", Buffer.from("not json"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].urgent, true);
  const { events } = frigate.getActivity();
  assert.deepEqual(
    events.map((e) => [e.label, e.announced]),
    [
      ["doorbell", true],
      ["person", false],
    ],
  );
});

test("says what was seen in plain words", () => {
  const camera = "front_door";
  assert.equal(describeSighting({ camera, label: "person" }), "Someone at the front door");
  assert.equal(
    describeSighting({ camera, label: "person", subLabel: "Alice" }),
    "Alice at the front door",
  );
  assert.equal(describeSighting({ camera, label: "car" }), "Car at the front door");
});

test("keeps the latest JPEG for each camera and label", () => {
  const { frigate, receive } = setup();
  receive("frigate/doorbell/person/snapshot", JPEG, true);
  receive("frigate/doorbell/car/snapshot", Buffer.from("<html>"));
  const [snapshot, ...rest] = frigate.getActivity().snapshots;
  assert.equal(rest.length, 0);
  assert.equal(snapshot.receivedAt, null);
  assert.equal("image" in snapshot, false);
  assert.deepEqual(frigate.getSnapshotImage("doorbell", "person"), JPEG);
  assert.equal(frigate.getSnapshotImage("doorbell", "car"), undefined);
});

function setupPushes(options: Partial<FrigateOptions> = {}) {
  const pushed: MobilePushRequest[] = [];
  const recorded: ActivityInput[] = [];
  const feed = setup({
    pushToEligible: async (request) => void pushed.push(request),
    recordActivity: (entry) => void recorded.push(entry),
    ...options,
  });
  const event = (after: Record<string, unknown>, type = "new") =>
    feed.receive("frigate/events", Buffer.from(JSON.stringify({ type, after })));
  return { ...feed, pushed, recorded, event };
}

const push = (camera: string, label: string, eventId: string) => ({
  data: { url: "/cameras", camera, label, eventId },
  preview: { eventId, camera, label },
});

const person = (id: string) => ({ id, camera: "porch", label: "person" });

test("pushes doorbell rings at once as urgent, and pictured people as normal", () => {
  const { pushed, event } = setupPushes();
  event({ id: "1", camera: "doorbell", label: "doorbell", has_snapshot: false });
  event({ ...person("2"), has_snapshot: true });
  event({ ...person("2"), has_snapshot: true }, "update");
  event({ ...person("3"), has_snapshot: true, sub_label: ["Alice", 0.9] });
  event({ id: "4", camera: "porch", label: "car" });

  assert.deepEqual(pushed, [
    {
      alert: "doorbell",
      title: "Front Door",
      body: "Ding",
      urgent: true,
      ...push("doorbell", "doorbell", "1"),
    },
    {
      alert: "people",
      title: "Person detected",
      body: "Seen on porch",
      ...push("porch", "person", "2"),
    },
    {
      alert: "people",
      title: "Person (Alice)",
      body: "Seen on porch",
      ...push("porch", "person", "3"),
    },
  ]);
});

test("holds a person's push until there is a picture, then sends it once", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { frigate, pushed, recorded, event } = setupPushes();
  event(person("1"));
  assert.equal(pushed.length, 0);
  assert.equal(recorded.length, 1);
  assert.equal(frigate.getActivity().events.length, 1);

  event({ ...person("1"), has_snapshot: false, sub_label: "Alice" }, "update");
  event({ ...person("other"), has_snapshot: true }, "update");
  assert.equal(pushed.length, 0);

  event({ ...person("1"), has_snapshot: true }, "update");
  assert.deepEqual(
    pushed.map(({ title }) => title),
    ["Person (Alice)"],
  );

  event({ ...person("1"), has_snapshot: true }, "update");
  event(person("1"), "end");
  t.mock.timers.tick(60_000);
  assert.equal(pushed.length, 1);
  assert.equal(recorded.length, 1);
  assert.equal(frigate.getActivity().events.length, 1);
});

test("sends a person's push without a picture when the event ends or the wait is over", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { pushed, event } = setupPushes();
  event(person("1"));
  event({ ...person("1"), sub_label: ["Bob", 0.8] }, "end");
  assert.deepEqual(
    pushed.map(({ title }) => title),
    ["Person (Bob)"],
  );

  event(person("2"));
  t.mock.timers.tick(1_999);
  assert.equal(pushed.length, 1);
  t.mock.timers.tick(1);
  assert.equal(pushed.length, 2);
  event({ ...person("2"), has_snapshot: true }, "update");
  event(person("2"), "end");
  assert.equal(pushed.length, 2);
});

test("stop drops the pushes still being held", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { frigate, pushed, event } = setupPushes({ personSnapshotWaitMs: 25 });
  event(person("1"));
  event(person("2"));
  frigate.stop();
  t.mock.timers.tick(60_000);
  event({ ...person("1"), has_snapshot: true }, "update");
  event(person("2"), "end");
  assert.equal(pushed.length, 0);
});

test("falls back to the newest snapshot of the same camera", () => {
  const { frigate, receive } = setup();
  const image = (byte: number) => Buffer.from([0xff, 0xd8, byte]);
  receive("frigate/porch/person/snapshot", image(1));
  receive("frigate/porch/car/snapshot", image(2));
  receive("frigate/garage/dog/snapshot", image(3));

  assert.deepEqual(frigate.getFallbackSnapshotImage("porch", "person"), image(1));
  assert.deepEqual(frigate.getFallbackSnapshotImage("porch", "cat"), image(2));
  assert.deepEqual(frigate.getFallbackSnapshotImage("porch"), image(2));
  receive("frigate/porch/person/snapshot", image(4));
  assert.deepEqual(frigate.getFallbackSnapshotImage("porch", "cat"), image(4));
  assert.equal(frigate.getFallbackSnapshotImage("attic", "person"), undefined);
});

test("a failing push does not keep the doorbell from being announced", async () => {
  const { frigate, sent, receive } = setup({
    log: { ...console, warn: () => {} },
    pushToEligible: () => Promise.reject(new Error("offline")),
  });
  const after = { id: "1", camera: "doorbell", label: "doorbell" };
  receive("frigate/events", Buffer.from(JSON.stringify({ type: "new", after })));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sent.length, 1);
  assert.equal(frigate.getActivity().events[0].announced, true);
});
