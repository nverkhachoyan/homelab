import assert from "node:assert/strict";
import { test } from "node:test";
import { createCachedFetcher } from "./cache.js";

function counter(options: { shouldCache?: (value: number) => boolean } = {}) {
  const clock = { now: 0, loads: 0 };
  const fetcher = createCachedFetcher({
    ttlMs: 100,
    load: async () => ++clock.loads,
    now: () => clock.now,
    ...options,
  });
  return { clock, fetcher };
}

test("serves the cached value until the TTL expires", async () => {
  const { clock, fetcher } = counter();
  assert.equal(await fetcher.get(), 1);
  clock.now = 99;
  assert.equal(await fetcher.get(), 1);
  clock.now = 100;
  assert.equal(await fetcher.get(), 2);
});

test("shares one load between concurrent callers", async () => {
  const { clock, fetcher } = counter();
  assert.deepEqual(await Promise.all([fetcher.get(), fetcher.get(), fetcher.get()]), [1, 1, 1]);
  assert.equal(clock.loads, 1);
});

test("retries after a rejected load", async () => {
  let loads = 0;
  const fetcher = createCachedFetcher({
    ttlMs: 100,
    load: async () => {
      if (++loads === 1) throw new Error("down");
      return loads;
    },
  });
  const first = fetcher.get();
  const second = fetcher.get();
  await assert.rejects(first, /down/);
  await assert.rejects(second, /down/);
  assert.equal(await fetcher.get(), 2);
});

test("does not cache rejected values", async () => {
  const { fetcher } = counter({ shouldCache: (value) => value > 1 });
  assert.equal(await fetcher.get(), 1);
  assert.equal(await fetcher.get(), 2);
  assert.equal(await fetcher.get(), 2);
});

test("loads again after invalidate", async () => {
  const { fetcher } = counter();
  assert.equal(await fetcher.get(), 1);
  fetcher.invalidate();
  assert.equal(await fetcher.get(), 2);
});

test("invalidate during an in-flight load starts a fresh load and ignores the stale result", async () => {
  const firstLoad = Promise.withResolvers<number>();
  let loads = 0;
  const fetcher = createCachedFetcher({
    ttlMs: 100,
    load: async () => {
      loads += 1;
      return loads === 1 ? firstLoad.promise : loads;
    },
  });

  const staleCall = fetcher.get();
  fetcher.invalidate();
  const freshCall = fetcher.get();

  assert.equal(await freshCall, 2);
  firstLoad.resolve(1);
  assert.equal(await staleCall, 1);
  // Stale result must not overwrite the fresh cached value.
  assert.equal(await fetcher.get(), 2);
  assert.equal(loads, 2);
});
