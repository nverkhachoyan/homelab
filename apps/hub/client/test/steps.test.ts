import assert from "node:assert/strict";
import { test } from "node:test";
import { stepFrom } from "../lib/steps.ts";

const percent = { min: 0, max: 100, step: 10 };
const brightness = { ...percent, min: 1 };
const degrees = { min: 50, max: 90, step: 1 };

test("steps go to the next round value", () => {
  assert.equal(stepFrom(37, 1, percent), 40);
  assert.equal(stepFrom(37, -1, percent), 30);
  assert.equal(stepFrom(40, 1, percent), 50);
  assert.equal(stepFrom(40, -1, percent), 30);
  assert.equal(stepFrom(70, 1, degrees), 71);
});

test("steps stay within the range", () => {
  assert.equal(stepFrom(100, 1, percent), 100);
  assert.equal(stepFrom(0, -1, percent), 0);
  assert.equal(stepFrom(10, -1, brightness), 1);
  assert.equal(stepFrom(1, 1, brightness), 10);
  assert.equal(stepFrom(0, 1, brightness), 10);
});
