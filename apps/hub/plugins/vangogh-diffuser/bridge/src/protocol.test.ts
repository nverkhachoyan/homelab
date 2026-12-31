import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildPowerPayload,
  buildSettingsPayload,
  framePayload,
  parseTlvPayload,
} from "./protocol.js";

function booleanPoint(dp: number, value: number): Buffer {
  return Buffer.from([0x00, dp, 0x01, value]);
}

function variablePoint(dp: number, data: Buffer): Buffer {
  return Buffer.concat([Buffer.from([0x00, dp, 0xaf, 0x00, data.length]), data]);
}

test("power commands fit in one frame", () => {
  assert.deepEqual(framePayload(buildPowerPayload(true), 7), [
    Buffer.from([7, 1, 0xff, 0x01, 0x00, 0x01, 0x01, 0x01]),
  ]);
});

test("payloads filling the last frame get an empty terminator", () => {
  const frames = framePayload(Buffer.alloc(36, 0xaa), 9);
  assert.deepEqual(
    frames.map((f) => f.length),
    [20, 20, 2],
  );
  assert.deepEqual(frames[2], Buffer.from([9, 3]));
});

test("parses power, fan, lock, name, versions, oil, grades and schedules", () => {
  const oil = Buffer.alloc(13);
  oil.writeUInt16BE(200, 1);
  oil.writeUInt16BE(178, 5);
  const dp23 = Buffer.from(
    "010101043e081e0c00013e0d00111e01410900151e01ff0000173b1464008014012c",
    "hex",
  );
  const dp14 = Buffer.from("02000f012c012c000f", "hex");
  const state = parseTlvPayload(
    Buffer.concat([
      Buffer.from([0x00, 0x08]),
      booleanPoint(1, 1),
      variablePoint(2, Buffer.from([1, 1, 1])),
      Buffer.from([0x00, 0x03, 0x11, 0x01]),
      variablePoint(5, Buffer.from("00.10.00 012.39.10")),
      variablePoint(6, Buffer.from("Attic\0\0\0")),
      variablePoint(8, oil),
      variablePoint(14, dp14),
      variablePoint(23, dp23),
    ]),
  );
  assert.deepEqual(state, {
    name: "Attic",
    power: true,
    fan: true,
    childLock: true,
    oilPercent: 89,
    deviceMode: "24h",
    grade: 20,
    countdownFlags: 0x80,
    grades: [
      { grade: 1, workSeconds: 15, pauseSeconds: 300 },
      { grade: 2, workSeconds: 300, pauseSeconds: 15 },
    ],
    schedules: [
      { enabled: false, days: [1, 2, 3, 4, 5], start: "08:30", end: "12:00", grade: 1 },
      { enabled: false, days: [1, 2, 3, 4, 5], start: "13:00", end: "17:30", grade: 1 },
      { enabled: false, days: [0, 6], start: "09:00", end: "21:30", grade: 1 },
      { enabled: true, days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "23:59", grade: 20 },
    ],
    pcbaVersion: "00.10.00",
    firmwareVersion: "012.39.10",
  });
});

test("encodes and round-trips device settings payloads", () => {
  const schedules = [
    { enabled: true, days: [1, 2, 3, 4, 5], start: "08:00", end: "22:00", grade: 14 },
    { enabled: false, days: [0, 6], start: "09:30", end: "21:15", grade: 20 },
  ];
  const payload = buildSettingsPayload(
    {
      fan: false,
      childLock: true,
      deviceMode: "schedule",
      grade: 18,
      schedules,
    },
    undefined,
    new Date(2026, 11, 31, 9, 45, 12),
  );
  assert.equal(payload[0], 0xff);
  assert.equal(payload[1], 4);
  const parsed = parseTlvPayload(payload);
  assert.equal(parsed.fan, false);
  assert.equal(parsed.childLock, true);
  assert.equal(parsed.deviceMode, "schedule");
  assert.equal(parsed.grade, 18);
  assert.deepEqual(parsed.schedules, schedules);
});

test("treats idle mode=1 placeholder hour as 24h mode", () => {
  const dp23Idle = Buffer.from(
    "010101043e081e0c00013e0d00111e01410900151e01ff0000173b1401008014012c",
    "hex",
  );
  const idle = parseTlvPayload(
    Buffer.concat([Buffer.from([0x00, 0x02]), booleanPoint(1, 0), variablePoint(23, dp23Idle)]),
  );
  assert.equal(idle.deviceMode, "24h");
  assert.equal(idle.grade, 20);

  const active = parseTlvPayload(
    Buffer.concat([Buffer.from([0x00, 0x02]), booleanPoint(1, 1), variablePoint(23, dp23Idle)]),
  );
  assert.equal(active.deviceMode, "countdown");
});

test("keeps earlier values when a payload is truncated or unknown", () => {
  const power = Buffer.concat([Buffer.from([0x00, 0x02]), booleanPoint(1, 0)]);
  const truncated = Buffer.concat([power, Buffer.from([0x00, 0x08, 0xaf, 0x00, 0x0d, 0x01])]);
  const unknown = Buffer.concat([power, Buffer.from([0x00, 0x09, 0x77, 0x01])]);
  assert.equal(parseTlvPayload(truncated).power, false);
  assert.equal(parseTlvPayload(truncated).oilPercent, null);
  assert.equal(parseTlvPayload(unknown).power, false);
  assert.equal(parseTlvPayload(Buffer.alloc(0)).power, null);
});
