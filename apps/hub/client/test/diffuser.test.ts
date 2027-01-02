import assert from "node:assert/strict";
import { test } from "node:test";
import type { DiffuserStatus } from "../../plugins/vangogh-diffuser/types.ts";
import { describeDeviceSettings } from "../../plugins/vangogh-diffuser/ui/describe.ts";

const base: DiffuserStatus = {
  online: true,
  bridgeOnline: true,
  name: "Diffuser",
  power: false,
  fan: null,
  childLock: false,
  oilPercent: 80,
  isLowOnOil: false,
  deviceMode: null,
  grade: null,
  grades: [],
  schedules: [],
  burstActive: false,
  burstEndsAt: null,
  bridgeHost: "bridge",
};

test("describeDeviceSettings formats 24-hour mode without duplicating the label when grade is unknown", () => {
  assert.equal(
    describeDeviceSettings({ ...base, deviceMode: "24h", grade: null, fan: true }),
    "24-hour · Fan on",
  );
  assert.equal(describeDeviceSettings({ ...base, deviceMode: "24h", grade: null }), "24-hour");
  assert.equal(
    describeDeviceSettings({ ...base, deviceMode: "24h", grade: 5, fan: false }),
    "Grade 5 · 24-hour · Fan off",
  );
});

test("describeDeviceSettings formats schedule, countdown, and quick modes", () => {
  assert.equal(
    describeDeviceSettings({
      ...base,
      deviceMode: "schedule",
      schedules: [
        { enabled: true, days: [1], start: "08:00", end: "20:00", grade: 4 },
        { enabled: false, days: [2], start: "09:00", end: "18:00", grade: 2 },
      ],
    }),
    "1 schedule",
  );
  assert.equal(describeDeviceSettings({ ...base, deviceMode: "countdown" }), "Timer");
  assert.equal(describeDeviceSettings({ ...base, deviceMode: "quick" }), "Quick spray");
});
