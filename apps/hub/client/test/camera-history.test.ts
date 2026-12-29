import assert from "node:assert/strict";
import { test } from "node:test";
import type { FeedEvent } from "../../plugins/frigate/ui/events.ts";
import {
  dayAt,
  dayBefore,
  dayLabel,
  eventsOfDay,
  fileName,
  filterEvents,
  kindOf,
  knownPeople,
  neighborsOf,
  presentKinds,
} from "../../plugins/frigate/ui/history.ts";

process.env.TZ = "America/Los_Angeles";

const event = (id: string, label: string, subLabel: string | null = null, at = 0): FeedEvent => ({
  id,
  camera: "doorbell",
  label,
  subLabel,
  startTime: new Date(at).toISOString(),
  endTime: null,
  announced: false,
  recorded: true,
  thumbnail: null,
  snapshot: null,
  clip: null,
});

const EVENTS = [
  event("1", "person", "Alice"),
  event("2", "car"),
  event("3", "person"),
  event("4", "dog"),
  event("5", "person", "Bob"),
  event("6", "person", "Alice"),
  event("7", "car", "Alice"),
  event("8", "package"),
];
const ids = (events: FeedEvent[]) => events.map(({ id }) => id).join("");

test("events are filtered by kind and by who was recognized", () => {
  assert.equal(ids(filterEvents(EVENTS, { kind: "all", person: null })), "12345678");
  assert.equal(ids(filterEvents(EVENTS, { kind: "person", person: null })), "1356");
  assert.equal(ids(filterEvents(EVENTS, { kind: "animal", person: null })), "4");
  assert.equal(ids(filterEvents(EVENTS, { kind: "person", person: "Alice" })), "16");
  assert.equal(ids(filterEvents(EVENTS, { kind: "car", person: "Alice" })), "");
  assert.equal(kindOf("constructor"), null);
});

test("only what was seen is offered as a filter", () => {
  assert.deepEqual(knownPeople(EVENTS), ["Alice", "Bob"]);
  assert.deepEqual(knownPeople([]), []);
  assert.deepEqual(presentKinds(EVENTS), ["person", "car", "animal"]);
});

test("days start at midnight, also when the clocks change", () => {
  const now = new Date(2026, 2, 9, 15, 30).getTime();
  for (const ago of [0, 1, 2]) {
    const { start, end, key } = dayBefore(now, ago);
    assert.equal(key, `2026-03-0${9 - ago}`);
    assert.equal(dayAt(end - 1, now).ago, ago);
    assert.equal(new Date(start).getHours(), 0);
    assert.equal(new Date(start).getDate(), 9 - ago);
    assert.equal(new Date(end).getDate(), 10 - ago);
  }
  assert.equal(dayLabel(dayBefore(now, 0)), "Today");
  assert.equal(dayLabel(dayBefore(now, 1)), "Yesterday");
  const day = dayBefore(now, 1);
  const inDay = [
    event("a", "car", null, day.end),
    event("b", "car", null, day.end - 1),
    event("c", "car", null, day.start),
    event("d", "car", null, day.start - 1),
  ];
  assert.equal(ids(eventsOfDay(inDay, day)), "bc");
});

test("events lead to the newer and the older one", () => {
  const around = (id: string) => {
    const { newer, older } = neighborsOf(EVENTS, id);
    return [newer?.id ?? null, older?.id ?? null];
  };
  assert.deepEqual(around("1"), [null, "2"]);
  assert.deepEqual(around("4"), ["3", "5"]);
  assert.deepEqual(around("8"), ["7", null]);
  assert.deepEqual(around("gone"), [null, null]);
});

test("saved files are named after the camera and the time", () => {
  const time = new Date(2026, 0, 5, 7, 8, 9).getTime();
  assert.equal(fileName("doorbell", time, "mp4"), "doorbell_2026-01-05_07-08-09.mp4");
});
