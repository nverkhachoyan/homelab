import assert from "node:assert/strict";
import { test } from "node:test";
import type { FeedEvent } from "../../plugins/frigate/ui/events.ts";
import {
  describeMoment,
  groupMoments,
  momentAt,
  neighborMoment,
} from "../../plugins/frigate/ui/moments.ts";

const event = (
  label: string,
  start: number,
  end: number | null,
  { subLabel = null, clip = "clip" }: { subLabel?: string | null; clip?: string | null } = {},
): FeedEvent => ({
  id: `${label}-${start}`,
  camera: "doorbell",
  label,
  subLabel,
  startTime: new Date(start * 1000).toISOString(),
  endTime: end === null ? null : new Date(end * 1000).toISOString(),
  announced: false,
  recorded: true,
  thumbnail: null,
  snapshot: null,
  clip,
});

const spans = (events: FeedEvent[]) =>
  groupMoments(events).map(({ start, end, events: joined }) => [start, end, joined.length]);

test("what is seen together becomes one moment, newest first", () => {
  const events = [event("person", 100, 110), event("doorbell", 105, 106), event("car", 120, 130)];
  assert.deepEqual(spans([...events, event("person", 500, null)]), [
    [500, null, 1],
    [100, 130, 3],
  ]);
  const [moment] = groupMoments(events);
  assert.equal(moment.main.label, "doorbell");
  assert.equal(describeMoment(moment), "Doorbell ring, person and car");
  assert.deepEqual(groupMoments([]), []);
});

test("a parked car does not swallow the rest of the day", () => {
  assert.deepEqual(spans([event("car", 0, 9000), event("person", 3000, 3010)]), [
    [3000, 3010, 1],
    [0, 9000, 1],
  ]);
  const busy = Array.from({ length: 100 }, (_, index) =>
    event("person", index * 10, index * 10 + 5),
  );
  assert.ok(groupMoments(busy).length >= 3);
});

test("names are said once, and known people by their name", () => {
  const describe = (...events: FeedEvent[]) => describeMoment(groupMoments(events)[0]);
  assert.equal(describe(event("person", 1, 2), event("person", 3, 4)), "Person");
  assert.equal(
    describe(
      event("person", 1, 2),
      event("person", 3, 4, { subLabel: "Alice" }),
      event("car", 3, 4),
    ),
    "Alice and car",
  );
  assert.equal(describe(event("bark", 1, 2)), "Barking");
});

test("previous and next leave out what has no video", () => {
  const moments = groupMoments([
    event("person", 1000, 1010),
    event("car", 2000, 2010, { clip: null }),
    event("person", 3000, 3010),
  ]);
  assert.equal(neighborMoment(moments, 1000, "next")?.start, 3000);
  assert.equal(neighborMoment(moments, 2500, "previous")?.start, 1000);
  assert.equal(neighborMoment(moments, 1003, "previous"), null);
  assert.equal(neighborMoment(moments, 2998, "next"), null);
  assert.equal(momentAt(moments, 995, 5)?.start, 1000);
  assert.equal(momentAt(moments, 1500, 5), null);
});
