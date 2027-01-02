import assert from "node:assert/strict";
import { test } from "node:test";
import { pushTarget, serializePushPreviewCredential } from "../lib/push.ts";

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

test("a hybrid iOS and Android push opens the camera it was about", () => {
  assert.deepEqual(
    pushTarget({
      url: "/cameras",
      plugin: "frigate",
      camera: "doorbell",
      label: "person",
      eventId: "1.2-a",
      snapshotUrl: "/api/x",
    }),
    {
      pathname: "/cameras",
      params: { plugin: "frigate", camera: "doorbell", label: "person", eventId: "1.2-a" },
    },
  );
});

test("the notification extension is told the hub's address in one form", () => {
  for (const [input, hubUrl] of [
    ["https://hub.example", "https://hub.example"],
    [" https://hub.example/ ", "https://hub.example"],
    ["HTTPS://Hub.Example:8443/base//", "https://hub.example:8443/base"],
    ["http://localhost:8080/", "http://localhost:8080"],
  ]) {
    const saved = serializePushPreviewCredential(input, "secret");
    assert.deepEqual(JSON.parse(saved ?? "null"), { hubUrl, snapshotToken: "secret" }, input);
  }
});

test("nothing is saved for the extension without a usable address and token", () => {
  for (const url of [
    "",
    "hub.example",
    "ftp://hub.example",
    "https://",
    "https://user:pass@hub.example",
    "https://hub.example?next=1",
    "https://hub.example#top",
  ]) {
    assert.equal(serializePushPreviewCredential(url, "secret"), null, url);
  }
  assert.equal(serializePushPreviewCredential("https://hub.example", ""), null);
});
