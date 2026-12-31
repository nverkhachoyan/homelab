import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { createMemoryStore } from "../../server/sdk.js";
import type { AlexaRemote } from "./alexa-remote.js";
import { AlexaClient } from "./client.js";

const silentLog = { debug() {}, info() {}, warn() {}, error() {} };

function setup(cookie?: unknown) {
  let finishInit: (err?: Error | null) => void = () => {};
  const remote: AlexaRemote = Object.assign(new EventEmitter(), {
    init: (_options: unknown, callback: (err?: Error | null) => void) => {
      finishInit = callback;
    },
    find: () => undefined,
    sendSequenceCommand: () => {},
    stop: () => {},
  });
  const client = new AlexaClient(
    {
      language: "en-US",
      amazonPage: "amazon.com",
      serviceHost: "pitangui.amazon.com",
      loginProxy: { host: "hub.test", port: 3456 },
    },
    createMemoryStore(cookie),
    silentLog,
    () => remote,
  );
  client.start();
  return { client, finishInit: (err?: Error) => finishInit(err) };
}

test("stays quiet while initializing and once ready", () => {
  const { client, finishInit } = setup({ saved: true });
  assert.deepEqual(client.getAlerts(), []);
  finishInit();
  assert.deepEqual(client.getAlerts(), []);
});

test("asks to sign in until the proxy login succeeds", () => {
  const { client, finishInit } = setup();
  const alert = ["Alexa sign-in required (open http://hub.test:3456)."];
  assert.deepEqual(client.getAlerts(), alert);
  finishInit(new Error("Please open http://hub.test:3456 to sign in"));
  assert.deepEqual(client.getAlerts(), alert);
  finishInit();
  assert.deepEqual(client.getAlerts(), []);
});

test("reports a failed connection and clears it on recovery", () => {
  const { client, finishInit } = setup({ saved: true });
  finishInit(new Error("no network"));
  assert.deepEqual(client.getAlerts(), ["Alexa connection failed: no network."]);
  finishInit();
  assert.deepEqual(client.getAlerts(), []);
});
