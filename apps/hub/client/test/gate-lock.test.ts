import assert from "node:assert/strict";
import { test } from "node:test";
import type { LockStatus } from "../../plugins/gate-lock/types.ts";
import {
  describeGate,
  type GateContext,
  needsCheck,
  pollInterval,
  withSent,
} from "../../plugins/gate-lock/ui/describe.ts";

const NOW = Date.parse("2026-12-30T18:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const locked: LockStatus = {
  name: "Gate",
  bridgeOnline: true,
  reachable: true,
  locked: true,
  batteryPercent: 80,
  checkedAt: ago(0.5),
  running: null,
  unconfirmed: null,
  lastUnlock: null,
};
const describe = (changes: Partial<LockStatus> = {}, context: Partial<GateContext> = {}) =>
  describeGate(
    { ...locked, ...changes },
    {
      now: NOW,
      connected: true,
      canControl: true,
      timeAgo: () => "27 min ago",
      clockTime: () => "5:33 PM",
      ...context,
    },
  );

test("only a recent reading is stated as a fact", () => {
  const now = describe();
  assert.deepEqual([now.title, now.tone, now.locked], ["Gate is locked", "ok", true]);
  assert.deepEqual([now.canUnlock, now.canLock], [true, false]);

  for (const checkedAt of [ago(2), ago(27), ago(-10)]) {
    const old = describe({ checkedAt });
    assert.equal(old.title, "Was locked");
    assert.equal(old.detail, "27 min ago, may have changed");
    assert.deepEqual([old.tone, old.locked, old.check], ["muted", null, "Check now"]);
  }
});

test("nothing claims a position that is not certain", () => {
  const unconfirmed = { action: "unlock", by: "Sam", at: ago(1) } as const;
  const uncertain: [Partial<LockStatus>, Partial<GateContext>?][] = [
    [{ locked: null }],
    [{ checkedAt: null }],
    [{ checkedAt: ago(5) }],
    [{ running: "refresh" }],
    [{ running: "unlock" }],
    [{ running: "lock" }],
    [{ unconfirmed }],
    [{ unconfirmed: { ...unconfirmed, action: "lock" } }],
    [{ unconfirmed, running: "refresh" }],
    [{ reachable: false }],
    [{ reachable: null, locked: null }],
    [{ bridgeOnline: false }],
    [{}, { connected: false }],
  ];
  for (const [changes, context] of uncertain) {
    const view = describe(changes, context);
    assert.equal(view.locked, null, view.title);
    assert.notEqual(view.tone, "ok", view.title);
    assert.doesNotMatch(view.title, /is (un)?locked/);
  }
});

test("an unconfirmed command outranks what was read before it", () => {
  const command = { by: "Sam", at: ago(0.1) };
  const unlock = describe({ unconfirmed: { ...command, action: "unlock" } });
  assert.equal(unlock.title, "Gate may be unlocked");
  assert.deepEqual([unlock.canUnlock, unlock.canLock, unlock.check], [false, true, "Check again"]);
  const lock = describe({ unconfirmed: { ...command, action: "lock" }, reachable: false });
  assert.equal(lock.title, "Gate may not be locked");
});

test("there is no slider when an unlock could not arrive or is on its way", () => {
  for (const [changes, context] of [
    [{ bridgeOnline: false }],
    [{ reachable: false }],
    [{ running: "unlock" }],
    [{ locked: false }],
    [{}, { connected: false }],
    [{}, { canControl: false }],
  ] as [Partial<LockStatus>, Partial<GateContext>?][]) {
    assert.equal(describe(changes, context).canUnlock, false);
  }
  assert.equal(describe({ reachable: false }).detail, "Last seen locked at 5:33 PM");
});

test("people who may only look get the status without any buttons", () => {
  for (const changes of [{}, { locked: false }, { checkedAt: ago(9) }, { bridgeOnline: false }]) {
    const view = describe(changes, { canControl: false });
    assert.deepEqual([view.check, view.canLock, view.canUnlock], [null, false, false]);
  }
});

test("an answer from before the command does not bring the old position back", () => {
  const view = describe(withSent(locked, ["unlock"]));
  assert.deepEqual([view.title, view.sending, view.canUnlock], ["Unlocking…", "unlock", false]);
  assert.equal(withSent(locked, ["refresh", "lock"]).running, "lock");
  assert.equal(withSent({ ...locked, running: "unlock" }, ["refresh"]).running, "unlock");
  assert.equal(withSent(locked, ["refresh"]).running, "refresh");
  assert.equal(withSent(locked, []).running, null);
});

test("people who may only look do not see a slider that moves by itself", () => {
  const view = describe({ running: "unlock" }, { canControl: false });
  assert.deepEqual([view.title, view.sending], ["Unlocking…", null]);
});

test("says who unlocked the gate, but only while that explains why it is open", () => {
  const lastUnlock = { action: "unlock", by: "Sam", at: ago(1) } as const;
  assert.equal(describe({ locked: false, lastUnlock }).detail, "By Sam, 27 min ago");
  const mine = describe({ locked: false, lastUnlock }, { userName: "Sam" });
  assert.equal(mine.detail, "By you, 27 min ago");
  const earlier = { ...lastUnlock, at: ago(60) };
  assert.match(describe({ locked: false, lastUnlock: earlier }).detail, /^Checked/);
});

test("a hub that does not send the newer fields yet still works", () => {
  const { running, unconfirmed, lastUnlock, ...older } = locked;
  const view = describeGate(older, {
    now: NOW,
    connected: true,
    canControl: true,
    timeAgo: () => "just now",
    clockTime: () => "",
  });
  assert.equal(view.title, "Gate is locked");
});

test("checks the gate only when that could tell something new", () => {
  assert.equal(needsCheck(locked, NOW), false);
  assert.equal(needsCheck({ ...locked, checkedAt: ago(3) }, NOW), true);
  assert.equal(needsCheck({ ...locked, reachable: false }, NOW), true);
  assert.equal(needsCheck({ ...locked, checkedAt: ago(3), bridgeOnline: false }, NOW), false);
  assert.equal(needsCheck({ ...locked, checkedAt: ago(3), running: "refresh" }, NOW), false);
});

test("asks often only while something may be changing", () => {
  assert.equal(pollInterval({ ...locked, running: "unlock" }, NOW), 2_000);
  assert.equal(pollInterval(locked, NOW), 5_000);
  assert.equal(pollInterval({ ...locked, checkedAt: ago(10) }, NOW), 60_000);
  assert.equal(pollInterval(null, NOW), 60_000);
});
