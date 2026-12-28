import assert from "node:assert/strict";
import { test } from "node:test";
import { pushTarget } from "../lib/push.ts";

test("notifications open only the app's own pages", () => {
  assert.equal(pushTarget({ url: "/cameras" })?.pathname, "/cameras");
  assert.deepEqual(pushTarget({ url: "/system" }), { pathname: "/system", params: {} });
  for (const url of [
    "https://evil.example",
    "//evil.example",
    "hub://cameras",
    "/cameras/../admin",
    "/nope",
    "",
    5,
    null,
  ]) {
    assert.equal(pushTarget({ url }), null, String(url));
  }
  for (const data of [undefined, null, "/cameras", {}]) assert.equal(pushTarget(data), null);
});

test("the page learns what the notification was about", () => {
  assert.deepEqual(
    pushTarget({
      url: "/cameras",
      camera: "doorbell",
      eventId: "1.2-a",
      snapshotUrl: "/api/x",
      count: 3,
      nested: { a: 1 },
    }),
    { pathname: "/cameras", params: { camera: "doorbell", eventId: "1.2-a" } },
  );
});
