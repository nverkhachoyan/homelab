import assert from "node:assert/strict";
import { test } from "node:test";
import { pushTarget } from "../lib/push.ts";

test("notifications open only the app's own pages", () => {
  assert.equal(pushTarget({ url: "/cameras", camera: "doorbell" }), "/cameras");
  assert.equal(pushTarget({ url: "/system" }), "/system");
  assert.equal(pushTarget({ url: "/overview" }), "/overview");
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
