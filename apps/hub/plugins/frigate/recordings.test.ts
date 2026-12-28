import assert from "node:assert/strict";
import { test } from "node:test";
import { joinSegments } from "./recordings.js";

const segment = (start_time: number, end_time: number) => ({ start_time, end_time, motion: 1 });

test("segments become the stretches that can be played", () => {
  assert.deepEqual(
    joinSegments([
      segment(20, 29.96),
      segment(0, 9.96),
      segment(10, 19.96),
      segment(76, 85),
      segment(80, 83),
      segment(88, 90),
    ]),
    [
      { start: 0, end: 29.96 },
      { start: 76, end: 90 },
    ],
  );
  assert.deepEqual(joinSegments([]), []);
  assert.throws(() => joinSegments({ message: "no" }), /invalid answer/);
});
