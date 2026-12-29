import assert from "node:assert/strict";
import { test } from "node:test";
import { AnswerCache } from "./cache.js";

test("answers are shared and remembered until they are too old", async () => {
  let now = 0;
  let asked = 0;
  const cache = new AnswerCache(() => now);
  const ask = () => cache.get("days", 100, async () => ++asked);

  assert.deepEqual(await Promise.all([ask(), ask()]), [1, 1]);
  now = 99;
  assert.equal(await ask(), 1);
  now = 100;
  assert.equal(await ask(), 2);
});

test("a failure is not remembered", async () => {
  const cache = new AnswerCache();
  await assert.rejects(cache.get("days", 1000, async () => Promise.reject(new Error("offline"))));
  assert.equal(await cache.get("days", 1000, async () => "back"), "back");
});

test("only the newest answers are kept", async () => {
  const cache = new AnswerCache();
  let asked = 0;
  const ask = (key: string) => cache.get(key, 1000, async () => ++asked);
  await ask("first");
  for (let index = 0; index < 60; index += 1) await ask(`${index}`);
  assert.equal(await ask("59"), 61);
  assert.equal(await ask("first"), 62);
});
