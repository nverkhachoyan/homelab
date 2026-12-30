import assert from "node:assert/strict";
import { test } from "node:test";
import type { FeedEvent } from "../../plugins/frigate/ui/events.ts";
import {
  assumeOngoing,
  clipPath,
  clockTicks,
  describeSpan,
  gapBetween,
  groupMarkers,
  isRecorded,
  joinRanges,
  nearestRecorded,
  pickThumbnails,
  playbackFrom,
  playbackPath,
  positionOf,
  rankEvent,
  stillPath,
  suggestClip,
  tickStep,
  timeAt,
  watchableParts,
} from "../../plugins/frigate/ui/timeline.ts";

process.env.TZ = "America/Los_Angeles";

const RANGES = [
  { start: 1000, end: 1600 },
  { start: 1700, end: 9000 },
];

const event = (id: string, start: number, end: number | null): FeedEvent => ({
  id,
  camera: "doorbell",
  label: "person",
  subLabel: null,
  startTime: new Date(start * 1000).toISOString(),
  endTime: end === null ? null : new Date(end * 1000).toISOString(),
  announced: false,
  recorded: true,
  thumbnail: null,
  snapshot: null,
  clip: null,
});
const at = (...parts: [number, number, number, number?, number?]) =>
  new Date(...(parts as [number, number, number])).getTime() / 1000;

test("a moment that was not recorded leads to the nearest one that was", () => {
  assert.equal(nearestRecorded(1200, RANGES), 1200);
  assert.equal(nearestRecorded(1610, RANGES), 1599);
  assert.equal(nearestRecorded(1690, RANGES), 1700);
  assert.equal(nearestRecorded(0, RANGES), 1000);
  assert.equal(nearestRecorded(99_999, RANGES), 8999);
  assert.equal(nearestRecorded(5, []), null);
  assert.deepEqual(
    [999, 1000, 1600, 1650, 1700].map((time) => isRecorded(time, RANGES)),
    [false, true, false, false, true],
  );
});

test("playback loads up to an hour of video and stops where the recordings do", () => {
  const spans = (time: number, ranges = RANGES) =>
    playbackFrom(time, ranges)?.ranges.map(({ start, end }) => [start, end]);
  assert.deepEqual(spans(1500.8), [
    [1500, 1600],
    [1700, 5200],
  ]);
  assert.equal(playbackFrom(1500.8, RANGES)?.start, 1500);
  assert.equal(playbackFrom(1500.8, RANGES)?.end, 5200);
  assert.equal(playbackFrom(8000, RANGES)?.end, 9000);
  assert.equal(playbackFrom(8000, []), null);
});

test("a day of short clips plays in one go", () => {
  const clips = [0, 3, 7, 11, 13].map((hour) => ({
    start: hour * 3600 + 100,
    end: hour * 3600 + 130,
  }));
  const playback = playbackFrom(100, clips);
  assert.equal(playback?.ranges.length, 4);
  assert.equal(playback?.end, 11 * 3600 + 130);
});

test("positions in the video and times on the clock agree across a gap", () => {
  const playback = playbackFrom(1500, RANGES);
  assert.ok(playback);
  for (const [position, time] of [
    [0, 1500],
    [99, 1599],
    [100, 1700],
    [160, 1760],
  ]) {
    assert.equal(timeAt(position, playback), time);
    assert.equal(positionOf(time, playback), position);
  }
  assert.equal(positionOf(1650, playback), 100);
  assert.equal(positionOf(1499, playback), null);
  assert.equal(positionOf(5200, playback), null);
  assert.equal(timeAt(99_999, playback), 5200);
  assert.equal(timeAt(-3, playback), 1500);
});

test("video that is longer than its stretch does not push later moments away", () => {
  const playback = playbackFrom(0, [
    { start: 0, end: 100, length: 102 },
    { start: 200, end: 300, length: 100 },
  ]);
  assert.ok(playback);
  assert.equal(timeAt(51, playback), 50);
  assert.equal(positionOf(50, playback), 51);
  assert.equal(timeAt(112, playback), 210);
  assert.equal(positionOf(210, playback), 112);
});

test("days that share the segment around midnight are joined without counting it twice", () => {
  const joined = joinRanges([
    [{ start: 0, end: 105, length: 105 }],
    [
      { start: 95, end: 300, length: 205 },
      { start: 400, end: 410 },
    ],
  ]);
  assert.deepEqual(joined, [
    { start: 0, end: 300, length: 300 },
    { start: 400, end: 410, length: 10 },
  ]);
  assert.deepEqual(joinRanges([joined, joined]), joined);
  assert.deepEqual(joinRanges([[], []]), []);
});

test("skipped time only counts what has no video", () => {
  assert.equal(gapBetween(1500, 1800, RANGES), 100);
  assert.equal(gapBetween(1700, 1800, RANGES), 0);
  assert.equal(gapBetween(8000, 10_000, RANGES), 1000);
  assert.deepEqual([0.2, 45, 60, 3599, 3600, 50 * 3600, 72 * 3600].map(describeSpan), [
    "1 second",
    "45 seconds",
    "1 minute",
    "60 minutes",
    "1 hour",
    "2 days",
    "3 days",
  ]);
});

test("paths only hold whole seconds", () => {
  const playback = playbackFrom(1500.8, RANGES);
  assert.ok(playback);
  assert.equal(
    playbackPath("doorbell", playback),
    "cameras/doorbell/vod/start/1500/end/5200/master.m3u8",
  );
  assert.equal(stillPath("doorbell", 1500.8, "small"), "cameras/doorbell/stills/1500/small");
  assert.equal(clipPath("doorbell", { start: 10.9, end: 20.1 }), "cameras/doorbell/clip/10/21");
});

test("events that would touch share a marker", () => {
  const span = { start: 1000, end: 2000 };
  const markers = groupMarkers(
    [
      event("ongoing", 1900, null),
      event("b", 1240, 1300),
      event("a", 1200, 1250),
      event("c", 1320, 1330),
      event("cut", 900, 1050),
      event("before", 100, 200),
      event("after", 3000, 3010),
    ],
    span,
    30,
  );
  assert.deepEqual(
    markers.map(({ start, end, events }) => [start, end, events.map(({ id }) => id)]),
    [
      [1000, 1050, ["cut"]],
      [1200, 1330, ["c", "b", "a"]],
      [1900, 2000, ["ongoing"]],
    ],
  );
});

test("an event is only drawn where there is video of it", () => {
  assert.deepEqual(
    watchableParts({ start: 1500, end: 1800 }, RANGES).map(({ start, end }) => [start, end]),
    [
      [1500, 1600],
      [1700, 1800],
    ],
  );
  assert.equal(watchableParts({ start: 1200, end: 1200 }, RANGES).length, 1);
  assert.deepEqual(watchableParts({ start: 1610, end: 1650 }, RANGES), []);
});

test("labels get enough room at every zoom", () => {
  assert.equal(tickStep(4, 64), 60);
  assert.equal(tickStep(240 / 3600, 64), 1800);
  assert.equal(tickStep(60 / 3600, 64), 3 * 3600);
  assert.equal(tickStep(1 / 3600, 64), 24 * 3600);
});

const clock = (time: number) => {
  const date = new Date(time * 1000);
  return `${date.getDate()}/${date.getHours()}:${date.getMinutes()}`;
};

test("ticks are round on the clock and go on past midnight", () => {
  const start = at(2026, 0, 5, 21, 50);
  assert.deepEqual(clockTicks({ start, end: start + 4 * 3600 }, 3600).map(clock), [
    "5/22:0",
    "5/23:0",
    "6/0:0",
    "6/1:0",
  ]);
  assert.deepEqual(clockTicks({ start, end: start + 1800 }, 900).map(clock), ["5/22:0", "5/22:15"]);
});

test("ticks stay round when the clocks change", () => {
  const day = (month: number, date: number, step: number) =>
    clockTicks({ start: at(2026, month, date), end: at(2026, month, date + 1) - 1 }, step);
  // 23 hours, without 2 AM.
  assert.equal(day(2, 8, 3600).length, 23);
  assert.deepEqual(day(2, 8, 6 * 3600).map(clock), ["8/0:0", "8/6:0", "8/12:0", "8/18:0"]);
  // 25 hours, with 1 AM twice.
  const ticks = day(10, 1, 3600).map(clock);
  assert.equal(ticks.length, 25);
  assert.equal(ticks.filter((tick) => tick === "1/1:0").length, 2);
  assert.deepEqual(day(10, 1, 6 * 3600).map(clock), ["1/0:0", "1/6:0", "1/12:0", "1/18:0"]);
});

test("the rarer an event is, the more it stands out", () => {
  const rank = (label: string, subLabel: string | null = null) => rankEvent({ label, subLabel });
  const ranks = [
    rank("doorbell"),
    rank("person", "Alice"),
    rank("person"),
    rank("dog"),
    rank("car"),
    rank("umbrella"),
  ];
  assert.deepEqual(
    ranks,
    ranks.toSorted((a, b) => a - b),
  );
  assert.equal(new Set(ranks).size, ranks.length);
});

test("thumbnails keep their distance and show what matters most", () => {
  const span = { start: 1000, end: 9000 };
  const car = { ...event("car", 2000, 2010), label: "car" };
  const events = [event("late", 5000, 5010), event("person", 2100, 2110), car];
  assert.deepEqual(
    pickThumbnails(events, span, 600).map((thumbnail) => [thumbnail.time, thumbnail.event.id]),
    [
      [2000, "person"],
      [5000, "late"],
    ],
  );
  assert.equal(pickThumbnails(events, span, 50).length, 3);
  assert.deepEqual(pickThumbnails([], span, 600), []);
});

test("an event that begins during a long one still gets its own picture", () => {
  const events = [event("late", 3000, 3100), event("long", 1000, 3050)];
  assert.deepEqual(
    pickThumbnails(events, { start: 500, end: 9000 }, 600).map(({ time }) => time),
    [1000, 3000],
  );
});

test("what is offered for saving always has video", () => {
  const ranges = [
    { start: 1000, end: 1012 },
    { start: 5000, end: 9000 },
  ];
  assert.deepEqual(suggestClip(6000, ranges, 30), { start: 6000, end: 6030 });
  assert.deepEqual(suggestClip(8990, ranges, 30), { start: 8970, end: 9000 });
  assert.deepEqual(suggestClip(1008, ranges, 30), { start: 1000, end: 1012 });
  assert.deepEqual(suggestClip(1013, ranges, 30), { start: 1000, end: 1012 });
  assert.deepEqual(suggestClip(500, ranges, 30), { start: 500, end: 530 });
});

test("a camera that recorded a moment ago is still recording", () => {
  const [range] = assumeOngoing([{ start: 1000, end: 1600 }], 1700);
  assert.equal(range.start, 1000);
  assert.ok(range.end > 1600 && range.end < 1700);
  assert.equal(range.length, range.end - range.start);
});

test("a recording that stopped long ago is not drawn out", () => {
  const ranges = [{ start: 1000, end: 1600 }];
  assert.equal(assumeOngoing(ranges, 5000), ranges);
  assert.deepEqual(assumeOngoing([], 5000), []);
});
