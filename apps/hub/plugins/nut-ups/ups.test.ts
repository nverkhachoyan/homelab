import assert from "node:assert/strict";
import { test } from "node:test";
import type { NotifyRequest } from "../../server/sdk.js";
import { parseReading, UpsMonitor } from "./ups.js";
import { parseUpsdResponse, type UpsVariables } from "./upsd.js";

function response(...lines: string[]): string {
  return `${["BEGIN LIST VAR ups", ...lines, "END LIST VAR ups"].join("\n")}\n`;
}

const urgent = (message: string) => ({ message, urgent: true });

test("parses a variable list with escaped quotes and backslashes", () => {
  const variables = parseUpsdResponse(
    response(
      'VAR ups battery.charge "100"',
      'VAR ups ups.status "OL CHRG"',
      'VAR ups device.model "The \\"Big\\" one \\\\ two"',
    ),
    "ups",
  );
  assert.deepEqual(variables, {
    "battery.charge": "100",
    "ups.status": "OL CHRG",
    "device.model": 'The "Big" one \\ two',
  });
});

test("rejects errors and incomplete or malformed lists", () => {
  assert.throws(() => parseUpsdResponse("ERR UNKNOWN-UPS\n", "ups"), /UNKNOWN-UPS/);
  assert.throws(() => parseUpsdResponse("", "ups"), /Incomplete/);
  assert.throws(
    () => parseUpsdResponse('BEGIN LIST VAR ups\nVAR ups ups.load "1"\n', "ups"),
    /Incomplete/,
  );
  assert.throws(() => parseUpsdResponse("BEGIN LIST VAR ups\nEND LIST VAR ups", "ups"), /Incom/);
  assert.throws(() => parseUpsdResponse(response('VAR ups ups.load "1'), "ups"), /Malformed/);
});

test("decodes status tokens and readings", () => {
  const reading = parseReading({
    "ups.status": "OB DISCHRG LB RB",
    "battery.charge": "12",
    "battery.runtime": "90",
    "device.model": "CP1500",
  });
  assert.equal(reading.onBattery, true);
  assert.equal(reading.lowBattery, true);
  assert.equal(reading.replaceBattery, true);
  assert.equal(reading.batteryPercent, 12);
  assert.equal(reading.runtimeSeconds, 90);
  assert.equal(reading.loadPercent, null);
  assert.equal(reading.model, "CP1500");
});

function setup() {
  const ups = { up: true, status: "OL", charge: "100" };
  const sent: NotifyRequest[] = [];
  const changes = { count: 0 };
  const monitor = new UpsMonitor({
    name: "Zeus",
    log: { debug() {}, info() {}, warn() {}, error() {} },
    async query(): Promise<UpsVariables> {
      if (!ups.up) throw new Error("connection refused");
      return { "ups.status": ups.status, "battery.charge": ups.charge };
    },
    async notify(request) {
      sent.push(request);
    },
    onChange() {
      changes.count += 1;
    },
  });
  const poll = async (status = ups.status, charge = ups.charge) => {
    Object.assign(ups, { status, charge });
    await monitor.poll();
    return { alerts: monitor.getAlerts(), sent: sent.splice(0) };
  };
  return { ups, monitor, poll, changes };
}

test("announces power transitions once, but not the baseline", async () => {
  const { poll, changes } = setup();
  assert.deepEqual(await poll("OL"), { alerts: [], sent: [] });

  assert.deepEqual(await poll("OB DISCHRG", "80"), {
    alerts: [urgent("Zeus is running on battery (80%).")],
    sent: [
      {
        mode: "announce",
        urgent: true,
        message: "Power lost. Zeus is running on battery (80%).",
      },
    ],
  });
  assert.deepEqual((await poll()).sent, []);
  assert.equal(changes.count, 2);

  assert.deepEqual(await poll("OB LB", "10"), {
    alerts: [
      urgent("Zeus is running on battery (10%)."),
      urgent("Zeus battery is critically low (10%)."),
    ],
    sent: [{ mode: "announce", urgent: true, message: "Zeus battery is critically low (10%)." }],
  });

  assert.deepEqual(await poll("OL CHRG", "11"), {
    alerts: [],
    sent: [{ mode: "announce", urgent: false, message: "Power restored to Zeus." }],
  });
});

test("does not announce a hub start during an outage", async () => {
  const { poll } = setup();
  assert.deepEqual(await poll("OB"), {
    alerts: [urgent("Zeus is running on battery (100%).")],
    sent: [],
  });
});

test("alerts after two failed polls and remembers the power state", async () => {
  const { ups, monitor, poll, changes } = setup();
  await poll("OB");
  ups.up = false;
  assert.deepEqual((await poll()).alerts, [urgent("Zeus is running on battery (100%).")]);
  assert.equal(monitor.getStatus().online, false);
  assert.deepEqual((await poll()).alerts, ["UPS Zeus is unreachable."]);
  assert.equal(changes.count, 3);
  ups.up = true;
  assert.deepEqual((await poll()).sent, []);
  assert.equal(monitor.getStatus().online, true);
});
