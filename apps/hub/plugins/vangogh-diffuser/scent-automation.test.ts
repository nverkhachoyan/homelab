import assert from "node:assert/strict";
import { test } from "node:test";
import {
  findDeviceWarnings,
  findSkipReason,
  isWithinTimeWindow,
  type ScentTriggerContext,
} from "./scent-automation.js";

const NOW = new Date(2026, 0, 1, 12, 0, 0).getTime();

function context(
  overrides: Partial<ScentTriggerContext> = {},
  automation: Partial<ScentTriggerContext["automation"]> = {},
): ScentTriggerContext {
  return {
    bridgeOnline: true,
    burstPending: false,
    nowMs: NOW,
    ...overrides,
    automation: {
      enabled: true,
      burstSeconds: 180,
      cooldownMinutes: 45,
      stopWhenHvacStops: true,
      activeHoursEnabled: false,
      activeHoursStart: "07:00",
      activeHoursEnd: "22:30",
      lastTriggeredAt: null,
      lastTriggerReason: null,
      ...automation,
    },
  };
}

test("triggers when nothing blocks it", () => {
  assert.equal(findSkipReason(context()), null);
});

test("cooldown ends exactly after the configured minutes", () => {
  const lastTriggeredAt = new Date(NOW - 44 * 60_000).toISOString();
  assert.match(findSkipReason(context({}, { lastTriggeredAt })) ?? "", /1m left/);
  assert.equal(findSkipReason(context({ nowMs: NOW + 60_000 }, { lastTriggeredAt })), null);
});

test("skips when disabled, outside active hours, pending or without a bridge", () => {
  assert.notEqual(findSkipReason(context({}, { enabled: false })), null);
  assert.notEqual(findSkipReason(context({ burstPending: true })), null);
  assert.notEqual(findSkipReason(context({ bridgeOnline: false })), null);
  assert.equal(findSkipReason(context({}, { activeHoursEnabled: true })), null);
  const night = new Date(2026, 0, 1, 3, 15, 0).getTime();
  assert.match(
    findSkipReason(context({ nowMs: night }, { activeHoursEnabled: true })) ?? "",
    /outside active hours/,
  );
});

test("handles overnight time windows cleanly", () => {
  assert.equal(isWithinTimeWindow(new Date(2026, 0, 1, 23, 0), "22:00", "06:00"), true);
  assert.equal(isWithinTimeWindow(new Date(2026, 0, 1, 5, 30), "22:00", "06:00"), true);
  assert.equal(isWithinTimeWindow(new Date(2026, 0, 1, 14, 0), "22:00", "06:00"), false);
});

test("warns when onboard diffuser settings will block or starve auto-scent", () => {
  const evening = new Date(2026, 11, 30, 20, 0); // Wed 20:00
  const warnings = findDeviceWarnings(
    {
      online: true,
      fan: false,
      deviceMode: "schedule",
      grade: 1,
      schedules: [{ enabled: true, days: [1, 2, 3, 4, 5], start: "08:30", end: "17:30", grade: 1 }],
    },
    { enabled: true },
    evening,
  );
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /fan is off/i);
  assert.match(warnings[1], /blocking sprays/i);

  assert.deepEqual(
    findDeviceWarnings(
      { online: true, fan: true, deviceMode: "24h", grade: 20, schedules: [] },
      { enabled: true },
      evening,
    ),
    [],
  );

  const lowGrade = findDeviceWarnings(
    { online: true, fan: true, deviceMode: "24h", grade: 1, schedules: [] },
    { enabled: true },
    evening,
  );
  assert.equal(lowGrade.length, 1);
  assert.match(lowGrade[0], /Grade 1/);
});
