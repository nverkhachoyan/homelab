import assert from "node:assert/strict";
import { test } from "node:test";
import { createMemoryStore } from "../../server/sdk.js";
import { Passcode, type PasscodeFailures } from "./passcode.js";

const MINUTE_MS = 60_000;

test("pauses after five wrong guesses, also across a restart", () => {
  const store = createMemoryStore<PasscodeFailures>();
  let now = 0;
  const create = () => new Passcode("123456", store, () => now);
  const guesses = Array.from({ length: 5 }, () => create().check("000000"));
  assert.deepEqual(guesses, ["wrong", "wrong", "wrong", "wrong", "blocking"]);
  assert.equal(create().check("123456"), "blocked");
  now = 14 * MINUTE_MS;
  assert.equal(create().check("123456"), "blocked");
  now = 15 * MINUTE_MS;
  assert.equal(create().check("123456"), "ok");
});

test("a correct passcode forgets earlier mistakes", () => {
  const passcode = new Passcode("123456", createMemoryStore());
  for (let round = 0; round < 3; round += 1) {
    for (let guess = 0; guess < 4; guess += 1) assert.equal(passcode.check("12345"), "wrong");
    assert.equal(passcode.check("123456"), "ok");
  }
});
