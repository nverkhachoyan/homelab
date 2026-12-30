import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActivityEntry } from "../../server/types.js";
import { activityPath, describeSource, filterActivity, groupByDay } from "../lib/activity.ts";

const entry = (id: string, changes: Partial<ActivityEntry>): ActivityEntry => ({
  id,
  timestamp: "2026-12-27T12:00:00Z",
  source: "matter",
  category: "home",
  title: "Blinds opened",
  tone: "ok",
  ...changes,
});

test("activity requests carry only the filters in use", () => {
  assert.equal(activityPath(), "/api/activity?limit=100");
  assert.equal(
    activityPath({ q: "front & back", category: "security", limit: 20 }),
    "/api/activity?limit=20&category=security&q=front%20%26%20back",
  );
});

test("local filtering matches category, title and detail", () => {
  const events = [
    entry("a", {}),
    entry("b", { category: "security", title: "Person", detail: "Front door" }),
  ];
  const ids = (query: Parameters<typeof filterActivity>[1]) =>
    filterActivity(events, query).map(({ id }) => id);
  assert.deepEqual(ids({}), ["a", "b"]);
  assert.deepEqual(ids({ category: "home" }), ["a"]);
  assert.deepEqual(ids({ q: "FRONT" }), ["b"]);
  assert.deepEqual(ids({ q: "front", category: "home" }), []);
});

test("sources use friendly names", () => {
  assert.equal(describeSource(entry("a", { source: "sunpower" })), "Solar");
  assert.equal(describeSource(entry("a", { source: "gate-lock" })), "Gate");
  assert.equal(describeSource(entry("a", { source: "new", detail: "x" })), "new · x");
});

test("activity is grouped under the local day it happened on", () => {
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
  const days = groupByDay(
    [
      entry("a", { timestamp: at(27, 9) }),
      entry("b", { timestamp: at(27, 0) }),
      entry("c", { timestamp: at(26, 23) }),
      entry("d", { timestamp: at(20, 12) }),
    ],
    new Date(2026, 11, 27, 10),
  );
  assert.deepEqual(
    days.map(({ data }) => data.map(({ id }) => id)),
    [["a", "b"], ["c"], ["d"]],
  );
  assert.deepEqual(
    days.slice(0, 2).map(({ title }) => title),
    ["Today", "Yesterday"],
  );
});
