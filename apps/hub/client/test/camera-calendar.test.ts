import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addMonths,
  compareMonths,
  describeRecorded,
  hourSpans,
  monthOf,
  weeksOf,
} from "../../plugins/frigate/ui/month.ts";

process.env.TZ = "America/Los_Angeles";

const hour = (value: number, events = 0, seconds = 3590) => ({ hour: value, events, seconds });

test("months are laid out in whole weeks", () => {
  const weeks = weeksOf({ year: 2026, month: 11 });
  assert.equal(weeks.length, 5);
  assert.ok(weeks.every((week) => week.length === 7));
  assert.deepEqual(weeks[0].slice(0, 3), [null, null, "2026-12-01"]);
  assert.deepEqual(weeks[4].slice(3), ["2026-12-30", "2026-12-31", null, null]);
  // The clocks change in these months, which must not repeat or drop a day.
  for (const month of [2, 10]) {
    const days = weeksOf({ year: 2026, month }).flat().filter(Boolean);
    assert.equal(new Set(days).size, month === 2 ? 31 : 30);
  }
});

test("months go on over the year", () => {
  assert.deepEqual(monthOf("2026-12-24"), { year: 2026, month: 11 });
  assert.deepEqual(addMonths({ year: 2026, month: 11 }, 1), { year: 2027, month: 0 });
  assert.deepEqual(addMonths({ year: 2026, month: 0 }, -1), { year: 2025, month: 11 });
  assert.ok(compareMonths({ year: 2026, month: 11 }, { year: 2027, month: 0 }) < 0);
});

test("hours that look the same share a piece of the bar", () => {
  assert.deepEqual(hourSpans({ hours: [hour(1), hour(2), hour(3, 2), hour(7), hour(23, 1)] }), [
    { from: 1, to: 3, active: false },
    { from: 3, to: 4, active: true },
    { from: 7, to: 8, active: false },
    { from: 23, to: 24, active: true },
  ]);
  assert.deepEqual(hourSpans({ hours: [] }), []);
});

test("what a day has is said in plain words", () => {
  const day = "2020-12-24";
  const describe = (...hours: ReturnType<typeof hour>[]) => describeRecorded(day, { day, hours });
  assert.equal(describeRecorded(day, undefined), "No video saved");
  assert.equal(describe(hour(1, 0, 20)), "1 minute of video");
  assert.equal(describe(hour(1, 0, 1200), hour(2, 0, 600)), "30 minutes of video");
  assert.equal(describe(hour(1), hour(2), hour(3)), "About 3 hours of video");
  assert.equal(
    describe(...Array.from({ length: 24 }, (_, index) => hour(index))),
    "Video of the whole day",
  );
});
