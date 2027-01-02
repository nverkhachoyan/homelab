import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PUSH_ACTIONS,
  PUSH_CATEGORIES,
  pushTarget,
  resolveNotificationAction,
  serializePushPreviewCredential,
} from "../lib/push.ts";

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

const ring = {
  url: "/cameras",
  plugin: "frigate",
  camera: "front_door",
  label: "doorbell",
  eventId: "1.2-a",
  snoozeAlertId: "frigate/doorbell",
};
const person = { ...ring, label: "person", snoozeAlertId: "frigate/people" };
const problem = {
  url: "/system",
  plugin: "nut",
  alertId: "nut:power",
  snoozeAlertId: "hub/urgent-problems",
};

const toCameras = (params: Record<string, string>) => ({
  kind: "navigate",
  target: { pathname: "/cameras", params },
});
const ignore = { kind: "ignore" };

test("what the hub adds for itself does not reach the page", () => {
  const internal = Object.fromEntries(
    [
      "snapshotUrl",
      "snapshotPath",
      "snapshotFallbackPath",
      "previewPath",
      "alertId",
      "snoozeAlertId",
      "hubRich",
      "categoryId",
      "title",
      "body",
      "urgent",
      "channelId",
    ].map((name) => [name, "x"]),
  );
  const kept = { plugin: "frigate", camera: "c", label: "person", eventId: "1", live: "1" };
  assert.deepEqual(pushTarget({ url: "/cameras", ...kept, ...internal })?.params, kept);
});

test("the names of the buttons and categories are the ones the hub and the phone use", () => {
  assert.deepEqual(Object.values(PUSH_ACTIONS), [
    "watch_live",
    "view_event",
    "snooze_15m",
    "unlock_gate",
    "dismiss",
  ]);
  assert.deepEqual(Object.values(PUSH_CATEGORIES), [
    "frigate-doorbell",
    "frigate-doorbell-gate",
    "frigate-person",
    "hub-alert",
  ]);
});

test("a tap on the notification opens its page", () => {
  for (const identifier of [
    undefined,
    "",
    "expo.modules.notifications.actions.DEFAULT",
    "com.apple.UNNotificationDefaultActionIdentifier",
  ]) {
    for (const data of [ring, person, problem]) {
      assert.deepEqual(
        resolveNotificationAction(identifier, data),
        { kind: "navigate", target: pushTarget(data) },
        String(identifier),
      );
    }
    assert.deepEqual(resolveNotificationAction(identifier, { url: "https://evil" }), ignore);
    assert.deepEqual(resolveNotificationAction(identifier, null), ignore);
  }
});

test("watching a ring opens its camera live", () => {
  const live = { camera: "front_door", label: "doorbell", live: "1" };
  assert.deepEqual(resolveNotificationAction("watch_live", ring), toCameras(live));
  assert.deepEqual(
    resolveNotificationAction("watch_live", {}),
    toCameras({ label: "doorbell", live: "1" }),
  );
  for (const url of ["https://evil.example", "/nope", 5]) {
    assert.deepEqual(resolveNotificationAction("watch_live", { ...ring, url }), ignore);
  }
});

test("viewing an event opens it on its camera", () => {
  assert.deepEqual(
    resolveNotificationAction("view_event", person),
    toCameras({ camera: "front_door", eventId: "1.2-a" }),
  );
  assert.deepEqual(
    resolveNotificationAction("view_event", { eventId: "1.2-a", camera: 3 }),
    toCameras({ eventId: "1.2-a" }),
  );
  assert.deepEqual(
    resolveNotificationAction("view_event", { camera: "yard" }),
    toCameras({ camera: "yard" }),
  );
  assert.deepEqual(resolveNotificationAction("view_event", { camera: "", label: "x" }), ignore);
});

test("the unlock button only ever asks to confirm", () => {
  assert.deepEqual(resolveNotificationAction("unlock_gate", ring), {
    kind: "confirm-gate-unlock",
    camera: "front_door",
    label: "doorbell",
    eventId: "1.2-a",
  });
  assert.deepEqual(resolveNotificationAction("unlock_gate", { camera: 1 }), {
    kind: "confirm-gate-unlock",
  });
});

test("the people alert is snoozed for one camera, and every other alert as a whole", () => {
  const snooze = (data: unknown) => resolveNotificationAction("snooze_15m", data);
  assert.deepEqual(snooze(person), {
    kind: "snooze",
    alertId: "frigate/people",
    scope: "front_door",
    durationMinutes: 15,
  });
  assert.deepEqual(snooze(ring), {
    kind: "snooze",
    alertId: "frigate/doorbell",
    durationMinutes: 15,
  });
  assert.deepEqual(snooze({ ...person, camera: "" }), {
    kind: "snooze",
    alertId: "frigate/people",
    durationMinutes: 15,
  });
  for (const data of [{}, { snoozeAlertId: "" }, { snoozeAlertId: 4 }, { alertId: "a" }]) {
    assert.deepEqual(snooze(data), ignore);
  }
});

test("a problem is dismissed by its own ID, not by the kind of alert", () => {
  assert.deepEqual(resolveNotificationAction("dismiss", problem), {
    kind: "dismiss",
    id: "nut:power",
  });
  for (const data of [{}, { alertId: "" }, { alertId: 4 }, { snoozeAlertId: "a" }]) {
    assert.deepEqual(resolveNotificationAction("dismiss", data), ignore);
  }
});

test("an unknown button or a push without data does nothing", () => {
  assert.deepEqual(resolveNotificationAction("reboot", ring), ignore);
  for (const identifier of Object.values(PUSH_ACTIONS)) {
    for (const data of [undefined, null, "/cameras", 5]) {
      assert.deepEqual(resolveNotificationAction(identifier, data), ignore, identifier);
    }
  }
});
