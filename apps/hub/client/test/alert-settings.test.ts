import assert from "node:assert/strict";
import { test } from "node:test";
import type { AlertSettings } from "../../server/types.js";
import { activeSnoozes, scopeName, snoozeKey, snoozeLabel, withoutSnooze } from "../lib/alerts.ts";
import { formatTime } from "../lib/format.ts";

const NOW = Date.parse("2026-12-30T12:00:00Z");
const SOON = "2026-12-30T12:15:00.000Z";
const LATER = "2026-12-30T13:00:00.000Z";
const PAST = "2026-12-30T11:59:00.000Z";

const alert = (id: string, snoozedUntil?: string) => ({
  id,
  title: id,
  detail: "",
  enabled: true,
  ...(snoozedUntil ? { snoozedUntil } : {}),
});

const SETTINGS: AlertSettings = {
  alerts: [alert("frigate/people", LATER), alert("frigate/doorbell")],
  snoozes: [
    { alertId: "frigate/people", scope: "porch", snoozedUntil: SOON },
    { alertId: "frigate/people", snoozedUntil: LATER },
    { alertId: "frigate/people", scope: "front_door", snoozedUntil: SOON },
    { alertId: "frigate/people", scope: "garage", snoozedUntil: PAST },
    { alertId: "frigate/doorbell", scope: "porch", snoozedUntil: SOON },
  ],
};

const scopes = (alertId: string, settings = SETTINGS, now = NOW) =>
  activeSnoozes(settings, alertId, now).map(({ scope }) => scope ?? "all");

test("each alert lists its own running snoozes, the whole alert first and only once", () => {
  assert.deepEqual(scopes("frigate/people"), ["all", "front_door", "porch"]);
  assert.deepEqual(scopes("frigate/doorbell"), ["porch"]);
  assert.deepEqual(scopes("problems/urgent"), []);
  // One that the hub puts on the alert alone counts too.
  assert.deepEqual(scopes("a", { alerts: [alert("a", SOON)] }), ["all"]);
});

test("a snooze is gone from the moment it ends", () => {
  assert.deepEqual(scopes("frigate/people", SETTINGS, Date.parse(SOON)), ["all"]);
  assert.deepEqual(scopes("frigate/people", SETTINGS, Date.parse(LATER)), []);
});

test("a snooze says until when, and for which camera", () => {
  assert.equal(snoozeLabel({ snoozedUntil: SOON }), `Snoozed until ${formatTime(SOON)}`);
  assert.equal(
    snoozeLabel({ scope: "front_door", snoozedUntil: SOON }),
    `Front door — Snoozed until ${formatTime(SOON)}`,
  );
  assert.equal(scopeName("porch"), "Porch");
});

test("ending one snooze leaves the others running", () => {
  const camera = withoutSnooze(SETTINGS, "frigate/people", "porch");
  assert.deepEqual(scopes("frigate/people", camera), ["all", "front_door"]);
  assert.deepEqual(scopes("frigate/doorbell", camera), ["porch"]);
  assert.equal(camera.alerts[0].snoozedUntil, LATER);

  const whole = withoutSnooze(SETTINGS, "frigate/people");
  assert.deepEqual(scopes("frigate/people", whole), ["front_door", "porch"]);
  assert.equal("snoozedUntil" in whole.alerts[0], false);
  assert.equal(SETTINGS.alerts[0].snoozedUntil, LATER);
});

test("a camera's snooze is told apart from the whole alert's", () => {
  assert.equal(snoozeKey("a"), snoozeKey("a", ""));
  assert.notEqual(snoozeKey("a"), snoozeKey("a", "porch"));
});
