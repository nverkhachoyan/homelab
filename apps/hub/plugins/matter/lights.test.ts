import assert from "node:assert/strict";
import { test } from "node:test";
import { Light } from "./lights.js";
import type { MatterClient, MatterCommand } from "./matter-client.js";

const silentLog = { debug() {}, info() {}, warn() {}, error() {} };

function setup(changes: Record<string, unknown> = {}) {
  const attributes: Record<string, unknown> = {
    "1/6/0": true,
    "1/8/0": 51,
    "1/768/0": 169,
    "1/768/1": 254,
    "1/768/7": 250,
    "1/768/8": 0,
    "1/768/16395": 153,
    "1/768/16396": 370,
    ...changes,
  };
  const sent: MatterCommand[] = [];
  const link = { listening: false };
  const client: MatterClient = {
    isListening: () => link.listening,
    read: async (_nodeId, paths) =>
      Object.fromEntries(paths.map((path) => [path, attributes[path]])),
    invoke: async (command) => void sent.push(command),
  };
  const clock = { time: 0 };
  const light = new Light({
    name: "Bed",
    nodeId: 2,
    endpoint: 1,
    client,
    log: silentLog,
    offlineGraceMs: 1_000,
    now: () => clock.time,
  });
  return { light, client, attributes, sent, clock, link };
}

test("reads a color", async () => {
  const { light } = setup();
  await light.refresh();
  const { online, on, brightness, hue, kelvin, kelvinRange } = light.getStatus();
  assert.deepEqual([online, on, brightness, hue, kelvin], [true, true, 20, 240, null]);
  assert.deepEqual(kelvinRange, { min: 2703, max: 6536 });
});

test("reads a white tone", async () => {
  const { light } = setup({ "1/768/8": 2 });
  await light.refresh();
  const { hue, kelvin } = light.getStatus();
  assert.deepEqual([hue, kelvin], [null, 4000]);
});

test("offers no color or brightness for a plain light", async () => {
  const { light, attributes } = setup();
  for (const path of Object.keys(attributes)) if (path !== "1/6/0") delete attributes[path];
  await light.refresh();
  const { on, brightness, hasColor, kelvinRange } = light.getStatus();
  assert.deepEqual([on, brightness, hasColor, kelvinRange], [true, null, false, null]);
});

test("translates commands, turning the light on before changing its color", async () => {
  const { light, sent } = setup();
  await light.control({ action: "brightness", brightness: 100 });
  await light.control({ action: "color", hue: 240 });
  await light.control({ action: "white", kelvin: 4000 });
  assert.deepEqual(
    sent.map(({ name }) => name),
    ["MoveToLevelWithOnOff", "On", "MoveToHueAndSaturation", "On", "MoveToColorTemperature"],
  );
  assert.equal(sent[0].payload?.level, 254);
  assert.equal(sent[2].payload?.hue, 169);
  assert.equal(sent[4].payload?.colorTemperatureMireds, 250);
});

test("reports the new state after a command", async () => {
  const { light, client, attributes } = setup();
  client.invoke = async () => {
    attributes["1/6/0"] = false;
  };
  assert.equal((await light.control({ action: "off" })).on, false);
});

test("ignores a reading that a command has overtaken", async () => {
  const { light, client, attributes } = setup();
  const read = client.read;
  const slowRead = Promise.withResolvers<Record<string, unknown>>();
  client.read = () => slowRead.promise;
  const refresh = light.refresh();
  client.read = read;
  attributes["1/8/0"] = 254;
  await light.control({ action: "brightness", brightness: 100 });
  slowRead.resolve({ "1/6/0": true, "1/8/0": 51 });
  await refresh;
  assert.equal(light.getStatus().brightness, 100);
});

test("keeps the last state when the light stops answering", async () => {
  const { light, client } = setup();
  await light.refresh();
  client.read = async () => {
    throw new Error("lost");
  };
  await light.refresh();
  const { online, brightness, error } = light.getStatus();
  assert.deepEqual([online, brightness, error], [false, 20, "lost"]);
});

test("merges pushed changes into what it already knows", async () => {
  const { light } = setup();
  await light.refresh();
  light.applyAttributes({ "1/6/0": false });
  light.applyAttributes({ "1/8/0": 127, "2/6/0": true });
  const { on, brightness, hue, hasColor, kelvinRange } = light.getStatus();
  assert.deepEqual([on, brightness, hue, hasColor], [false, 50, 240, true]);
  assert.deepEqual(kelvinRange, { min: 2703, max: 6536 });
});

test("goes offline when unavailable and comes back", async () => {
  const { light } = setup();
  light.applyAttributes({}, true);
  assert.equal(light.getStatus().online, false);
  await light.refresh();
  light.applyAttributes({}, false);
  assert.equal(light.getStatus().online, false);
  light.applyAttributes({}, true);
  assert.deepEqual([light.getStatus().online, light.getStatus().brightness], [true, 20]);
});

test("does not let an older reading overwrite a pushed change", async () => {
  const { light, client } = setup();
  const slowRead = Promise.withResolvers<Record<string, unknown>>();
  client.read = () => slowRead.promise;
  const refresh = light.refresh();
  light.applyAttributes({ "1/6/0": false });
  slowRead.resolve({ "1/6/0": true, "1/8/0": 51 });
  await refresh;
  assert.deepEqual([light.getStatus().on, light.getStatus().brightness], [false, 20]);
});

test("preserves a pushed value that returned to its previous state during a read", async () => {
  const { light, client } = setup();
  await light.refresh();
  const slowRead = Promise.withResolvers<Record<string, unknown>>();
  client.read = () => slowRead.promise;
  const refresh = light.refresh();
  light.applyAttributes({ "1/6/0": false });
  light.applyAttributes({ "1/6/0": true });
  slowRead.resolve({ "1/6/0": false, "1/8/0": 51 });
  await refresh;
  assert.equal(light.getStatus().on, true);
});

test("does not mark the light offline when a failed read is overtaken by a push", async () => {
  const { light, client } = setup();
  await light.refresh();
  const slowRead = Promise.withResolvers<Record<string, unknown>>();
  client.read = () => slowRead.promise;
  const refresh = light.refresh();
  light.applyAttributes({ "1/6/0": false });
  slowRead.reject(new Error("timeout"));
  await refresh;
  assert.deepEqual([light.getStatus().online, light.getStatus().on], [true, false]);
});

test("warns once the light has been unreachable for the grace window", async () => {
  const { light, client, clock } = setup();
  await light.refresh();
  light.applyAttributes({}, false);
  clock.time = 999;
  const read = client.read;
  client.read = async () => {
    throw new Error("lost");
  };
  await light.refresh();
  assert.deepEqual(light.getAlerts(), []);
  clock.time = 1_000;
  assert.deepEqual(light.getAlerts(), ["Bed is unreachable."]);
  client.read = read;
  await light.refresh();
  assert.deepEqual(light.getAlerts(), []);
  light.applyAttributes({}, false);
  clock.time = 2_000;
  light.applyAttributes({}, true);
  assert.deepEqual(light.getAlerts(), []);
});

test("skips polling while listening and the server marks the light unavailable", async () => {
  const { light, client, link } = setup();
  link.listening = true;
  await light.refresh();

  let reads = 0;
  const originalRead = client.read;
  client.read = async (nodeId, paths) => {
    reads += 1;
    return originalRead(nodeId, paths);
  };

  light.applyAttributes({}, false);
  await light.refresh();
  assert.equal(reads, 0);
  assert.deepEqual([light.getStatus().online, light.getStatus().error], [false, undefined]);

  // Re-enables polling once the server reports the light available again.
  light.applyAttributes({}, true);
  await light.refresh();
  assert.equal(reads, 1);
  assert.equal(light.getStatus().online, true);
});

test("clears a prior read error once the server marks the light unavailable", async () => {
  const { light, client, link } = setup();
  link.listening = true;
  client.read = async () => {
    throw new Error("The device is unreachable");
  };
  await light.refresh();
  assert.equal(light.getStatus().error, "The device is unreachable");

  light.applyAttributes({}, false);
  assert.deepEqual([light.getStatus().online, light.getStatus().error], [false, undefined]);
});
