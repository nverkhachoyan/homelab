import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActivityEntry } from "../../server/types.js";
import { activityPath, describeSource, filterActivity } from "../lib/activity.ts";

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
  assert.equal(describeSource(entry("a", { source: "new", detail: "x" })), "new · x");
});
