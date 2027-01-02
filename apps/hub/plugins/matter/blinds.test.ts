import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Blinds } from "./blinds.js";
import type { MatterClient, MatterCommand } from "./matter-client.js";

const silentLog = { debug() {}, info() {}, warn() {}, error() {} };

function setup() {
  const attributes: Record<string, unknown> = {
    "1/258/10": 0,
    "1/258/11": 2900,
    "1/258/14": 2900,
    "1/47/12": 180,
  };
  const sent: MatterCommand[] = [];
  const reads: string[][] = [];
  const failures: Array<string | Promise<string>> = [];
  const nextFailure = async () => {
    const failure = await failures.shift();
    if (failure) throw new Error(failure);
  };
  const link = { listening: false };
  const clock = { time: 0 };
  const client: MatterClient = {
    isListening: () => link.listening,
    async read(_nodeId, paths) {
      reads.push(paths);
      await nextFailure();
      return Object.fromEntries(paths.map((path) => [path, attributes[path]]));
    },
    async invoke(command) {
      sent.push(command);
      await nextFailure();
    },
  };
  const blinds = new Blinds({
    name: "Bedroom",
    nodeId: 1,
    endpoint: 1,
    client,
    log: silentLog,
    followIntervalMs: 1,
    fallbackIntervalMs: 50,
    offlineGraceMs: 1_000,
    now: () => clock.time,
  });
  return { blinds, attributes, sent, reads, failures, link, clock };
}

test("reads the position and battery in percent, retrying lost messages", async () => {
  const { blinds, failures } = setup();
  failures.push("lost", "lost");
  await blinds.refresh();
  const { online, openPercent, batteryPercent, moving } = blinds.getStatus();
  assert.deepEqual([online, openPercent, batteryPercent, moving], [true, 71, 90, false]);
});

test("keeps the last position when the blinds stop answering", async () => {
  const { blinds, failures } = setup();
  await blinds.refresh();
  failures.push("lost", "lost", "lost");
  await blinds.refresh();
  const { online, openPercent, error } = blinds.getStatus();
  assert.deepEqual([online, openPercent, error], [false, 71, "lost"]);
});

test("moves to a position and follows the blinds until they arrive", async () => {
  const { blinds, attributes, sent } = setup();
  attributes["1/258/11"] = 4000;
  const status = await blinds.control({ action: "position", openPercent: 60 });
  assert.equal(status.moving, true);
  assert.deepEqual(
    [sent[0].name, sent[0].payload],
    ["GoToLiftPercentage", { liftPercent100thsValue: 4000 }],
  );
  await delay(20);
  assert.equal(blinds.getStatus().moving, true);
  attributes["1/258/14"] = 4000;
  await delay(20);
  const { moving, openPercent } = blinds.getStatus();
  assert.deepEqual([moving, openPercent], [false, 60]);
});

test("says where the blinds are going as soon as they accept a move", async () => {
  const { blinds, link } = setup();
  link.listening = true;
  await blinds.refresh();
  const accepted = await blinds.control({ action: "position", openPercent: 60 });
  assert.deepEqual([accepted.moving, accepted.openPercent, accepted.targetPercent], [true, 71, 60]);
  assert.equal((await blinds.control({ action: "close" })).targetPercent, 0);
  assert.equal((await blinds.control({ action: "stop" })).targetPercent, 0);
  blinds.stop();
});

test("believes the blinds about where they are going", async () => {
  const { blinds, link } = setup();
  link.listening = true;
  const move = blinds.control({ action: "position", openPercent: 60 });
  blinds.applyAttributes({ "1/258/11": 4100 });
  assert.equal((await move).targetPercent, 59);
  blinds.stop();
});

test("never repeats a lost move after stop was pressed", async () => {
  const { blinds, sent, failures } = setup();
  const lostMove = Promise.withResolvers<string>();
  failures.push(lostMove.promise);
  const move = blinds.control({ action: "close" });
  await blinds.control({ action: "stop" });
  lostMove.resolve("lost");
  await move;
  assert.deepEqual(
    sent.map(({ name }) => name),
    ["DownOrClose", "StopMotion"],
  );
  blinds.stop();
});

test("loads the blinds' details piece by piece when the server does not know them", async () => {
  const { blinds, sent, reads, failures } = setup();
  failures.push("Endpoint 1 does not exist");
  await blinds.control({ action: "open" });
  blinds.stop();
  assert.equal(sent.length, 2);
  assert.ok(reads.length > 1 && reads.every((paths) => paths.length === 1));
});

test("reports a move that never got through", async () => {
  const { blinds, sent, failures } = setup();
  failures.push("lost", "lost", "lost");
  await assert.rejects(blinds.control({ action: "open" }), /lost/);
  assert.equal(sent.length, 3);
});

test("warns about a low battery", async () => {
  const { blinds, attributes } = setup();
  await blinds.refresh();
  assert.deepEqual(blinds.getAlerts(), []);
  attributes["1/47/12"] = 24;
  await blinds.refresh();
  assert.deepEqual(blinds.getAlerts(), ["Bedroom: the battery is at 12%."]);
});

test("takes over pushed changes of its own endpoint", () => {
  const { blinds } = setup();
  blinds.applyAttributes({ "2/258/14": 0 });
  assert.equal(blinds.getStatus().online, false);
  blinds.applyAttributes({ "1/258/10": 1, "1/258/11": 4000, "1/258/14": 2900, "1/47/12": 24 });
  blinds.applyAttributes({ "1/258/14": 3500 });
  const { online, moving, openPercent, targetPercent, batteryPercent } = blinds.getStatus();
  assert.deepEqual(
    [online, moving, openPercent, targetPercent, batteryPercent],
    [true, true, 65, 60, 12],
  );
  blinds.applyAttributes({}, false);
  assert.deepEqual([blinds.getStatus().online, blinds.getStatus().moving], [false, false]);
});

test("does not let an older reading overwrite a pushed change", async () => {
  const { blinds } = setup();
  const refresh = blinds.refresh();
  blinds.applyAttributes({ "1/258/14": 0 });
  await refresh;
  assert.equal(blinds.getStatus().openPercent, 100);
});

test("waits for pushed changes instead of polling while listening", async () => {
  const { blinds, reads, link } = setup();
  link.listening = true;
  await blinds.control({ action: "position", openPercent: 60 });
  blinds.applyAttributes({ "1/258/10": 1, "1/258/11": 4000 });
  blinds.applyAttributes({ "1/258/10": 0 });
  assert.equal(blinds.getStatus().moving, true);
  blinds.applyAttributes({ "1/258/14": 4000 });
  assert.equal(blinds.getStatus().moving, false);
  await delay(80);
  assert.equal(reads.length, 0);
});

test("believes an arrival pushed before the command was answered", async () => {
  const { blinds, link } = setup();
  link.listening = true;
  const stop = blinds.control({ action: "stop" });
  blinds.applyAttributes({ "1/258/10": 0 });
  assert.equal((await stop).moving, false);
});

test("checks slowly in case a pushed change got lost", async () => {
  const { blinds, attributes, reads, link } = setup();
  link.listening = true;
  attributes["1/258/11"] = 4000;
  attributes["1/258/14"] = 4000;
  await blinds.control({ action: "position", openPercent: 60 });
  blinds.applyAttributes({ "1/258/10": 1 });
  await delay(20);
  assert.equal(reads.length, 0);
  await delay(80);
  assert.deepEqual([reads.length, blinds.getStatus().moving], [1, false]);
});

test("clears moving promptly on a no-op move when no movement push arrives", async () => {
  const { blinds, reads, link } = setup();
  link.listening = true;
  await blinds.refresh();
  reads.length = 0;
  await blinds.control({ action: "stop" });
  await delay(20);
  assert.deepEqual([reads.length, blinds.getStatus().moving], [1, false]);
});

test("warns once the blinds have been unreachable for the grace window", async () => {
  const { blinds, attributes, failures, clock } = setup();
  attributes["1/47/12"] = 24;
  await blinds.refresh();
  failures.push("lost", "lost", "lost");
  await blinds.refresh();
  clock.time = 999;
  blinds.applyAttributes({}, false);
  const battery = "Bedroom: the battery is at 12%.";
  assert.deepEqual(blinds.getAlerts(), [battery]);
  clock.time = 1_000;
  assert.deepEqual(blinds.getAlerts(), [battery, "Bedroom is unreachable."]);
  assert.deepEqual(blinds.getAlerts({ includeUnreachable: false }), [battery]);
  await blinds.refresh();
  assert.deepEqual(blinds.getAlerts(), [battery]);
  blinds.applyAttributes({}, false);
  clock.time = 2_000;
  blinds.applyAttributes({}, true);
  assert.deepEqual(blinds.getAlerts(), [battery]);
});

test("skips polling while listening and the server marks the blinds unavailable", async () => {
  const { blinds, reads, failures, link } = setup();
  link.listening = true;
  failures.push("lost", "lost", "lost");
  await blinds.refresh();
  assert.equal(blinds.getStatus().error, "lost");
  reads.length = 0;

  blinds.applyAttributes({}, false);
  assert.deepEqual([blinds.getStatus().online, blinds.getStatus().error], [false, undefined]);
  await blinds.refresh();
  assert.equal(reads.length, 0);

  blinds.applyAttributes({}, true);
  await blinds.refresh();
  assert.equal(reads.length, 1);
  assert.equal(blinds.getStatus().online, true);
});
