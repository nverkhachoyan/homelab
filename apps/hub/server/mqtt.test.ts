import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveClientId, topicMatches } from "./mqtt.js";

test("matches exact topics without wildcards", () => {
  assert.equal(topicMatches("frigate/events", "frigate/events"), true);
  assert.equal(topicMatches("frigate/events", "frigate/other"), false);
  assert.equal(topicMatches("frigate/events", "frigate/events/extra"), false);
  assert.equal(topicMatches("", "a"), false);
  assert.equal(topicMatches("a", ""), false);
});

test("matches single-level + wildcards", () => {
  assert.equal(topicMatches("frigate/+/+/snapshot", "frigate/doorbell/person/snapshot"), true);
  assert.equal(topicMatches("frigate/+/+/snapshot", "frigate/doorbell/snapshot"), false);
  assert.equal(topicMatches("a/+/c", "a//c"), true);
  assert.equal(topicMatches("+", "single"), true);
  assert.equal(topicMatches("+", "a/b"), false);
  assert.equal(topicMatches("+", "/finance"), false);
  assert.equal(topicMatches("+/+", "/finance"), true);
  assert.equal(topicMatches("/+", "/finance"), true);
});

test("matches multi-level # wildcards including parent level and respecting / boundaries", () => {
  assert.equal(topicMatches("#", "a"), true);
  assert.equal(topicMatches("#", "a/b/c"), true);
  assert.equal(topicMatches("#", "/a/b"), true);

  assert.equal(topicMatches("sport/tennis/player1/#", "sport/tennis/player1"), true);
  assert.equal(topicMatches("sport/tennis/player1/#", "sport/tennis/player1/"), true);
  assert.equal(topicMatches("sport/tennis/player1/#", "sport/tennis/player1/ranking"), true);
  assert.equal(
    topicMatches("sport/tennis/player1/#", "sport/tennis/player1/score/wimbledon"),
    true,
  );

  // Must respect / boundaries
  assert.equal(topicMatches("sport/tennis/player1/#", "sport/tennis/player10"), false);
  assert.equal(topicMatches("sport/tennis/player1/#", "sport/tennis/player10/ranking"), false);
  assert.equal(topicMatches("sport/tennis/player1/#", "sport/tennis"), false);

  // Leading slash boundary
  assert.equal(topicMatches("/#", "/a/b"), true);
  assert.equal(topicMatches("/#", "a/b"), false);

  // Combined + and #
  assert.equal(topicMatches("frigate/+/events/#", "frigate/front/events"), true);
  assert.equal(topicMatches("frigate/+/events/#", "frigate/front/events/new/1"), true);
  assert.equal(topicMatches("frigate/+/events/#", "frigate/front/other/1"), false);
});

test("does not match $-prefixed topics with leading wildcards", () => {
  assert.equal(topicMatches("#", "$SYS/broker/uptime"), false);
  assert.equal(topicMatches("+/broker/uptime", "$SYS/broker/uptime"), false);
  assert.equal(topicMatches("$SYS/#", "$SYS/broker/uptime"), true);
  assert.equal(topicMatches("$SYS/broker/+", "$SYS/broker/uptime"), true);
});

test("rejects malformed wildcard filters", () => {
  assert.equal(topicMatches("a/#/b", "a/x/b"), false);
  assert.equal(topicMatches("a/b#", "a/bc"), false);
  assert.equal(topicMatches("a/#b", "a/bc"), false);
  assert.equal(topicMatches("a/+b", "a/xb"), false);
  assert.equal(topicMatches("a/b+", "a/bx"), false);
});

test("resolves MQTT clientId from config, env, dev fallback, or default", () => {
  assert.equal(resolveClientId("custom-id", { MQTT_CLIENT_ID: "env-id" }, "box"), "custom-id");
  assert.equal(resolveClientId(undefined, { MQTT_CLIENT_ID: "env-id" }, "box"), "env-id");
  assert.equal(
    resolveClientId(undefined, { DEV_BYPASS_AUTH: "true", NODE_ENV: "development" }, "laptop"),
    "homelab-hub-dev-laptop",
  );
  assert.equal(
    resolveClientId(undefined, { DEV_BYPASS_AUTH: "true", NODE_ENV: "production" }, "pod"),
    "homelab-hub",
  );
  assert.equal(resolveClientId(undefined, {}, "pod"), "homelab-hub");
});
