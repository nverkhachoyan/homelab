import assert from "node:assert/strict";
import { test } from "node:test";
import { createCommandListener } from "./commands.js";
import type { DiffuserCommandRequest } from "./messages.js";

const TOPIC = "diffuser/vangogh/cmd";

function receive(payload: string, { topic = TOPIC, retain = false } = {}) {
  const ran: DiffuserCommandRequest[] = [];
  const listener = createCommandListener(TOPIC, (command) => void ran.push(command));
  listener(topic, Buffer.from(payload), { retain });
  return ran;
}

test("runs a command that was just sent", () => {
  const command = { id: "a", action: "burst", durationSeconds: 60 };
  assert.deepEqual(receive(JSON.stringify(command)), [command]);
});

test("ignores a retained command, which comes back on every reconnect", () => {
  assert.deepEqual(receive('{"action":"burst"}', { retain: true }), []);
});

test("ignores invalid commands and other topics", () => {
  for (const payload of ["burst", "null", "{}", '{"action":"explode"}']) {
    assert.deepEqual(receive(payload), []);
  }
  assert.deepEqual(receive('{"action":"on"}', { topic: "diffuser/vangogh/state" }), []);
});
