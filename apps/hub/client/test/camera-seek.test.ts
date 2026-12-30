import assert from "node:assert/strict";
import { test } from "node:test";
import type { RecordedRange } from "../../plugins/frigate/types.ts";
import { dayFrom, dayKey } from "../../plugins/frigate/ui/history.ts";
import { type Footage, resolveWish, timeOfWish, type Wish } from "../../plugins/frigate/ui/seek.ts";
import { joinRanges } from "../../plugins/frigate/ui/timeline.ts";

process.env.TZ = "America/Los_Angeles";

const NOW = new Date(2026, 11, 29, 9, 0).getTime();
const at = (date: number, hours: number, minutes = 0, seconds = 0) =>
  new Date(2026, 11, date, hours, minutes, seconds).getTime() / 1000;
const clip = (date: number, hours: number, minutes: number, length = 60): RecordedRange => ({
  start: at(date, hours, minutes),
  end: at(date, hours, minutes) + length,
});

/** The 24th and the 26th have clips, and the 28th and today were recorded all the time. */
const RECORDED: Record<string, RecordedRange[]> = {
  "2026-12-24": [clip(24, 8, 0), clip(24, 21, 30)],
  "2026-12-26": [clip(26, 12, 0)],
  "2026-12-28": [{ start: at(28, 0), end: at(29, 0) + 4 }],
  "2026-12-29": [{ start: at(29, 0) - 6, end: at(29, 8, 59, 50) }],
};
const EVENTS: Record<string, number[]> = {
  "2026-12-24": [at(24, 5), at(24, 21, 30, 20)],
  "2026-12-28": [at(28, 7, 42)],
};

function footageOf(loaded: string[], days: string[] | null = Object.keys(RECORDED)): Footage {
  const ranges = joinRanges(loaded.map((key) => RECORDED[key] ?? []));
  return {
    days,
    rangesOn: (key) => (loaded.includes(key) ? ranges : null),
    eventsOn: (key) => (loaded.includes(key) ? (EVENTS[key] ?? []) : null),
  };
}
const ALL = footageOf([...Object.keys(RECORDED), "2026-12-25", "2026-12-27"]);
const find = (wish: Wish, footage = ALL) => resolveWish(wish, footage, NOW);
const play = (time: number) => ({ kind: "play", time });

test("a recorded moment plays, and the newest ones are live", () => {
  assert.deepEqual(find({ kind: "at", time: at(28, 15) }), play(at(28, 15)));
  assert.deepEqual(find({ kind: "at", time: at(29, 8, 59, 45) }), { kind: "live" });
  assert.deepEqual(find({ kind: "after", time: at(29, 10) }), { kind: "live" });
});

test("a moment in a gap leads to the nearest one of that day only", () => {
  assert.deepEqual(find({ kind: "at", time: at(24, 9) }), play(at(24, 8, 0, 50)));
  assert.deepEqual(find({ kind: "at", time: at(24, 23, 59) }), play(at(24, 21, 30, 50)));
  assert.deepEqual(find({ kind: "at", time: at(25, 12) }), { kind: "nothing" });
});

test("nothing is decided before the recordings of the day are known", () => {
  const footage = footageOf(["2026-12-28"]);
  assert.deepEqual(find({ kind: "at", time: at(24, 9) }, footage), {
    kind: "load",
    key: "2026-12-24",
  });
  assert.deepEqual(find({ kind: "day", key: "2026-12-24" }, footage), {
    kind: "load",
    key: "2026-12-24",
  });
});

test("playback goes on over long gaps, also when days are in between", () => {
  assert.deepEqual(find({ kind: "after", time: at(24, 8, 1) }), play(at(24, 21, 30)));
  assert.deepEqual(find({ kind: "after", time: at(24, 21, 31) }), play(at(26, 12)));
  // Days without video are not even asked for.
  const footage = footageOf(["2026-12-24"]);
  assert.deepEqual(find({ kind: "after", time: at(24, 21, 31) }, footage), {
    kind: "load",
    key: "2026-12-26",
  });
});

test("going back over a gap leaves something to watch", () => {
  assert.deepEqual(find({ kind: "before", time: at(24, 21, 30, 20) }), play(at(24, 21, 30, 20)));
  assert.deepEqual(find({ kind: "before", time: at(24, 21, 29) }), play(at(24, 8, 0, 50)));
  assert.deepEqual(find({ kind: "before", time: at(28, 0) - 5 }), play(at(26, 12, 0, 50)));
  assert.deepEqual(find({ kind: "before", time: at(24, 7) }), { kind: "nothing" });
});

test("midnight is no obstacle", () => {
  assert.deepEqual(find({ kind: "after", time: at(29, 0) + 1 }), play(at(29, 0) + 1));
  assert.deepEqual(find({ kind: "at", time: at(29, 0) - 1 }), play(at(29, 0) - 1));
  assert.deepEqual(find({ kind: "before", time: at(29, 0) - 8 }), play(at(29, 0) - 8));
});

test("a day starts shortly before the first thing that has video", () => {
  // What was seen at 5 AM has no video any more.
  assert.deepEqual(find({ kind: "day", key: "2026-12-24" }), play(at(24, 21, 30, 15)));
  assert.deepEqual(find({ kind: "day", key: "2026-12-28" }), play(at(28, 7, 41, 55)));
  assert.deepEqual(find({ kind: "day", key: "2026-12-26" }), play(at(26, 12)));
  assert.deepEqual(find({ kind: "day", key: "2026-12-25" }), { kind: "nothing" });
});

test("without a list of days, the ones around are tried", () => {
  const unknown = footageOf(["2026-12-24"], null);
  assert.deepEqual(find({ kind: "after", time: at(24, 22) }, unknown), {
    kind: "load",
    key: "2026-12-25",
  });
  assert.deepEqual(find({ kind: "before", time: at(24, 7) }, unknown), {
    kind: "load",
    key: "2026-12-23",
  });
});

test("the timeline has somewhere to go while a day loads", () => {
  assert.equal(timeOfWish({ kind: "day", key: "2026-12-24" }, NOW), at(24, 12));
  assert.equal(timeOfWish({ kind: "day", key: "2026-12-29" }, NOW), NOW / 1000);
  assert.equal(timeOfWish({ kind: "at", time: 5 }, NOW), 5);
});

test("days that are shorter or longer still end where the next one starts", () => {
  for (const [key, hours] of [
    ["2026-03-08", 23],
    ["2026-11-01", 25],
    ["2026-12-31", 24],
  ] as const) {
    const day = dayFrom(key, NOW);
    assert.equal((day.end - day.start) / 3_600_000, hours);
    assert.equal(dayKey(day.start), key);
    assert.equal(dayKey(day.end - 1), key);
    assert.notEqual(dayKey(day.end), key);
  }
});
