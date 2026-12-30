import assert from "node:assert/strict";
import { test } from "node:test";
import {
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

test("pushes doorbell rings as urgent and people as normal", async () => {
  const pushed: MobilePushRequest[] = [];
  const { receive } = setup({
    pushToEligible: async (request) => void pushed.push(request),
    snapshotUrl: ({ id }) => `/snapshots/${id}`,
  });
  const event = (after: Record<string, unknown>, type = "new") =>
    receive("frigate/events", Buffer.from(JSON.stringify({ type, after })));
  event({ id: "1", camera: "doorbell", label: "doorbell" });
  event({ id: "2", camera: "porch", label: "person" });
  event({ id: "2", camera: "porch", label: "person" }, "update");
  event({ id: "3", camera: "porch", label: "person", sub_label: ["Alice", 0.9] });
  event({ id: "4", camera: "porch", label: "car" });

  const data = (camera: string, label: string, eventId: string) => ({
    url: "/cameras",
    camera,
    label,
    eventId,
    snapshotUrl: `/snapshots/${eventId}`,
  });
  assert.deepEqual(pushed, [
    {
      alert: "doorbell",
      title: "Front Door",
      body: "Ding",
      urgent: true,
      data: data("doorbell", "doorbell", "1"),
    },
    {
      alert: "people",
      title: "Person detected",
      body: "Seen on porch",
      data: data("porch", "person", "2"),
    },
    {
      alert: "people",
      title: "Person (Alice)",
      body: "Seen on porch",
      data: data("porch", "person", "3"),
    },
  ]);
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
