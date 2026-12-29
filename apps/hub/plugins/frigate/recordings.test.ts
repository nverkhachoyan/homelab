import assert from "node:assert/strict";
import { test } from "node:test";
import {
  joinSegments,
  listFrames,
  listRecordedDays,
  listVideos,
  PREVIEW_FILE,
  previewTarget,
} from "./recordings.js";

const segment = (start_time: number, end_time: number, duration?: number) => ({
  start_time,
  end_time,
  duration,
  motion: 1,
});

test("segments become the stretches that can be played", () => {
  assert.deepEqual(
    joinSegments([
      segment(20, 29.96),
      segment(0, 9.96),
      segment(10, 19.96),
      segment(76, 85, 9.5),
      segment(80, 83, 3),
      segment(88, 90),
    ]),
    [
      { start: 0, end: 29.96, length: 29.88 },
      { start: 76, end: 90, length: 14.5 },
    ],
  );
  assert.deepEqual(joinSegments([]), []);
  assert.throws(() => joinSegments({ message: "no" }), /invalid answer/);
});

test("days with video are listed oldest first, without empty hours", () => {
  const hour = (hour: string, duration: number, events = 0) => ({
    hour,
    duration,
    events,
    motion: 1,
  });
  assert.deepEqual(
    listRecordedDays([
      { day: "2026-12-24", events: 3, hours: [hour("21", 60.4, 2), hour("08", 3588, 1)] },
      { day: "2026-12-23", events: 0, hours: [hour("08", 0)] },
      { day: "2026-12-22", events: 0, hours: [hour("00", 10)] },
    ]),
    [
      { day: "2026-12-22", hours: [{ hour: 0, seconds: 10, events: 0 }] },
      {
        day: "2026-12-24",
        hours: [
          { hour: 8, seconds: 3588, events: 1 },
          { hour: 21, seconds: 60, events: 2 },
        ],
      },
    ],
  );
  assert.throws(() => listRecordedDays({}), /invalid answer/);
});

test("previews only lead to files of the camera", () => {
  const video = (src: string) => ({ src, start: 1, end: 2, type: "video/mp4" });
  assert.deepEqual(
    listVideos("doorbell", [
      video("/clips/previews/doorbell/1.5-2.25.mp4"),
      video("/clips/previews/gate/1-2.mp4"),
      video("/clips/previews/doorbell/../gate/1-2.mp4"),
    ]),
    [{ start: 1, end: 2, file: "1.5-2.25.mp4" }],
  );
  assert.deepEqual(
    listFrames("doorbell", [
      "preview_doorbell-20.5.webp",
      "preview_doorbell-10.webp",
      "preview_gate-10.webp",
      "preview_doorbell-side-10.webp",
    ]),
    [
      { time: 10, file: "10.webp" },
      { time: 20.5, file: "20.5.webp" },
    ],
  );
  assert.equal(previewTarget("doorbell", "1.5-2.mp4"), "/clips/previews/doorbell/1.5-2.mp4");
  assert.equal(
    previewTarget("doorbell", "10.5.webp"),
    "/api/preview/preview_doorbell-10.5.webp/thumbnail.webp",
  );
  for (const file of ["../1-2.mp4", "1-2.webm", "1.webp/x", "-1.mp4", "1.mp4"]) {
    assert.equal(PREVIEW_FILE.test(file), false, file);
  }
});
