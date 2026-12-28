import assert from "node:assert/strict";
import { test } from "node:test";
import type { FeedEvent } from "../../plugins/frigate/ui/events.ts";
import {
  DAY_S,
  groupMarkers,
  hourTicks,
  nearestRecorded,
  neighborMarker,
  pickThumbnails,
  playbackFrom,
  playbackPath,
  positionOf,
  rankEvent,
  stillPath,
  timeAt,
  timelineSpan,
} from "../../plugins/frigate/ui/timeline.ts";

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

test("the timeline is a day long and ends with what is already saved", () => {
  const { start, end } = timelineSpan(100_000.7);
  assert.equal(end, 99_980);
  assert.equal(end - start, DAY_S);
});

test("a moment that was not recorded leads to the nearest one that was", () => {
  assert.equal(nearestRecorded(1200, RANGES), 1200);
  assert.equal(nearestRecorded(1610, RANGES), 1599);
  assert.equal(nearestRecorded(1690, RANGES), 1700);
  assert.equal(nearestRecorded(0, RANGES), 1000);
  assert.equal(nearestRecorded(99_999, RANGES), 8999);
  assert.equal(nearestRecorded(5, []), null);
});

test("playback lasts up to an hour and stops where the recordings do", () => {
  assert.deepEqual(playbackFrom(1500.8, RANGES), {
    start: 1500,
    end: 5100,
    ranges: [
      { start: 1500, end: 1600 },
      { start: 1700, end: 5100 },
    ],
  });
  assert.equal(playbackFrom(8000, RANGES)?.end, 9000);
  assert.equal(playbackFrom(8000, []), null);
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
  assert.equal(positionOf(5100, playback), null);
  assert.equal(timeAt(99_999, playback), 5100);
  assert.equal(timeAt(-3, playback), 1500);
});

test("paths only hold whole seconds", () => {
  const playback = playbackFrom(1500.8, RANGES);
  assert.ok(playback);
  assert.equal(
    playbackPath("doorbell", playback),
    "cameras/doorbell/vod/start/1500/end/5100/master.m3u8",
  );
  assert.equal(stillPath("doorbell", 1500.8, "small"), "cameras/doorbell/stills/1500/small");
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
  assert.equal(neighborMarker(markers, 1200, "next")?.start, 1900);
  assert.equal(neighborMarker(markers, 1202, "previous")?.start, 1000);
  assert.equal(neighborMarker(markers, 1400, "previous")?.start, 1200);
  assert.equal(neighborMarker(markers, 1950, "next"), null);
  assert.equal(neighborMarker([], 1, "previous"), null);
});

test("ticks are on the hour", () => {
  const start = new Date(2026, 0, 5, 9, 30).getTime() / 1000;
  const hours = (every?: number) =>
    hourTicks({ start, end: start + 4 * 3600 }, every).map((time) =>
      [new Date(time * 1000).getHours(), new Date(time * 1000).getMinutes()].join(":"),
    );
  assert.deepEqual(hours(), ["10:0", "11:0", "12:0", "13:0"]);
  assert.deepEqual(hours(3), ["12:0"]);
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
