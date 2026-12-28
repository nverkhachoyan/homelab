import assert from "node:assert/strict";
import { test } from "node:test";
import type { FrigateActivity, FrigateRecordedEvent } from "../../plugins/frigate/types.ts";
import { describeEvent, listEvents, timelinePath } from "../../plugins/frigate/ui/events.ts";

const NOW = Date.parse("2026-01-01T12:00:00Z");
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();

const seen = (id: string, label: string, seconds: number, announced = false) => ({
  id,
  type: "new",
  camera: "doorbell",
  label,
  receivedAt: ago(seconds),
  announced,
});

const activity: FrigateActivity = {
  events: [
    seen("new", "person", 5),
    seen("ring", "doorbell", 30, true),
    seen("old", "person", 900),
  ],
  snapshots: [{ camera: "doorbell", label: "person", version: 7, receivedAt: null }],
};

const recorded: FrigateRecordedEvent = {
  id: "ring",
  camera: "doorbell",
  label: "doorbell",
  subLabel: null,
  startTime: ago(30),
  endTime: ago(20),
  hasClip: true,
  hasSnapshot: false,
  thumbnailUrl: "/api/plugins/frigate/events/ring/thumbnail",
  snapshotUrl: null,
  clipUrl: "/api/plugins/frigate/events/ring/clip",
};

test("without Frigate's list, MQTT events are shown and only the newest has the snapshot", () => {
  const events = listEvents(null, activity, NOW);
  assert.deepEqual(
    events.map(({ id, thumbnail, recorded }) => [id, thumbnail, recorded]),
    [
      ["new", "snapshots/doorbell/person?v=7", false],
      ["ring", null, false],
      ["old", null, false],
    ],
  );
});

test("Frigate's list is joined by announcements and by events it does not have yet", () => {
  const events = listEvents([recorded], activity, NOW);
  assert.deepEqual(
    events.map(({ id, announced, clip }) => [id, announced, clip]),
    [
      ["new", false, null],
      ["ring", true, "events/ring/clip"],
    ],
  );
});

test("the timeline surrounds the event without reaching into the future", () => {
  const start = NOW / 1000;
  const path = (startTime: string, endTime: string | null) =>
    timelinePath({ camera: "doorbell", startTime, endTime }, NOW);
  assert.equal(
    path(ago(100), ago(50)),
    `cameras/doorbell/vod/start/${start - 110}/end/${start - 40}/master.m3u8`,
  );
  assert.equal(
    path(ago(100), null),
    `cameras/doorbell/vod/start/${start - 110}/end/${start}/master.m3u8`,
  );
});

test("recognized faces are part of the description", () => {
  assert.equal(describeEvent({ label: "person", subLabel: "Alice" }), "Alice");
  assert.equal(describeEvent({ label: "car", subLabel: null }), "Car");
});
