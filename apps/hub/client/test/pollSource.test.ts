import assert from "node:assert/strict";
import { test } from "node:test";
import { invalidate, load, resetSources, setSourceData, sourceFor } from "../lib/pollSource.ts";

function controlled() {
  const pending: Array<(value: unknown) => void> = [];
  const fetcher = () => new Promise<unknown>((resolve) => pending.push(resolve));
  return { fetcher, pending };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("hooks sharing a fetcher share one request", async () => {
  const { fetcher, pending } = controlled();
  const source = sourceFor(fetcher);
  assert.equal(sourceFor(fetcher), source);
  void load(source);
  void load(source);
  await settle();
  assert.equal(pending.length, 1);
});

test("a change during a request is followed by another one", async () => {
  const { fetcher, pending } = controlled();
  const source = sourceFor(fetcher);
  void load(source);
  void invalidate(source);
  pending[0]("old");
  await settle();
  assert.equal(pending.length, 2);
  assert.deepEqual(source.snapshot, { data: "old", error: null, loading: true });
  pending[1]("new");
  await settle();
  assert.deepEqual(source.snapshot, { data: "new", error: null, loading: false });
});

test("an earlier answer does not undo a local update", async () => {
  const { fetcher, pending } = controlled();
  const source = sourceFor(fetcher);
  void load(source);
  setSourceData(source, "local");
  pending[0]("stale");
  await settle();
  assert.equal(source.snapshot.data, "local");
});

test("nothing from before sign-out reaches the next user", async () => {
  const { fetcher, pending } = controlled();
  const before = sourceFor(fetcher);
  setSourceData(before, "first user");
  void load(before);
  resetSources();
  pending[0]("first user, late");
  await settle();
  assert.deepEqual(sourceFor(fetcher).snapshot, { data: null, error: null, loading: true });
});
