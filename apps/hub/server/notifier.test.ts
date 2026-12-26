import assert from "node:assert/strict";
import { test } from "node:test";
import { Notifier } from "./notifier.js";
import type { Speaker } from "./plugin.js";
import type { PushMessage } from "./push.js";
import { createMemoryStore } from "./store.js";
import type { NotificationLogEntry, NotifyMode } from "./types.js";

interface SpeakCall {
  mode: NotifyMode;
  message: string;
  device: string;
}

interface FakeSpeakerOptions {
  defaultDevice?: string;
  rejectWith?: unknown;
}

function fakeSpeaker(options: FakeSpeakerOptions = {}) {
  const calls: SpeakCall[] = [];
  const speaker: Speaker = {
    defaultDevice: options.defaultDevice ?? "kitchen",
    async speak(mode, message, device) {
      calls.push({ mode, message, device });
      if (options.rejectWith !== undefined) throw options.rejectWith;
    },
  };
  return { speaker, calls };
}

// Checks the generated id/timestamp and returns the rest of the entry for comparison.
function withoutIdentity(entry: NotificationLogEntry) {
  const { id, timestamp, ...rest } = entry;
  assert.equal(typeof id, "string");
  assert.notEqual(id, "");
  assert.equal(new Date(timestamp).toISOString(), timestamp);
  return rest;
}

test("send rejects and records nothing when no speaker is configured", async () => {
  const notifier = new Notifier("");
  await assert.rejects(
    notifier.send({ mode: "speak", message: "hello", source: "test" }),
    /No enabled plugin can speak/,
  );
  assert.deepEqual(notifier.getLog(), []);
});

test("speak and announce use the default device when none is given", async () => {
  for (const mode of ["speak", "announce"] as const) {
    const notifier = new Notifier("");
    const { speaker, calls } = fakeSpeaker({ defaultDevice: "kitchen" });
    notifier.speaker = speaker;

    assert.deepEqual(await notifier.send({ mode, message: "dinner", source: "test" }), {
      status: "sent",
    });
    assert.deepEqual(await notifier.send({ mode, message: "dinner", device: "   ", source: "x" }), {
      status: "sent",
    });

    assert.deepEqual(calls, [
      { mode, message: "dinner", device: "kitchen" },
      { mode, message: "dinner", device: "kitchen" },
    ]);
  }
});

test("send uses the trimmed device when one is given and logs the sent entry", async () => {
  const notifier = new Notifier("");
  const { speaker, calls } = fakeSpeaker({ defaultDevice: "kitchen" });
  notifier.speaker = speaker;

  const response = await notifier.send({
    mode: "announce",
    message: "laundry done",
    device: "  garage  ",
    source: "washer",
  });

  assert.deepEqual(response, { status: "sent" });
  assert.deepEqual(calls, [{ mode: "announce", message: "laundry done", device: "garage" }]);

  const log = notifier.getLog();
  assert.equal(log.length, 1);
  assert.deepEqual(withoutIdentity(log[0]), {
    mode: "announce",
    message: "laundry done",
    urgent: false,
    source: "washer",
    device: "garage",
    status: "sent",
  });
});

test("quiet hours skip non-urgent notifications without speaking", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 0, 1, 23, 0, 0) });
  const notifier = new Notifier("22-8");
  const { speaker, calls } = fakeSpeaker();
  notifier.speaker = speaker;

  const reason = "quiet hours (22-8); set urgent to override";
  assert.deepEqual(await notifier.send({ mode: "speak", message: "late", source: "a" }), {
    status: "skipped",
    reason,
  });
  assert.deepEqual(
    await notifier.send({ mode: "speak", message: "late", urgent: false, source: "a" }),
    { status: "skipped", reason },
  );

  assert.deepEqual(calls, []);
  const log = notifier.getLog();
  assert.equal(log.length, 2);
  assert.deepEqual(withoutIdentity(log[0]), {
    mode: "speak",
    message: "late",
    urgent: false,
    source: "a",
    device: "kitchen",
    status: "skipped",
    reason,
  });
});

test("outside quiet hours notifications are spoken and recorded as sent", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 0, 1, 12, 0, 0) });
  const notifier = new Notifier("22-8");
  const { speaker, calls } = fakeSpeaker();
  notifier.speaker = speaker;

  assert.deepEqual(await notifier.send({ mode: "speak", message: "lunch", source: "b" }), {
    status: "sent",
  });

  assert.deepEqual(calls, [{ mode: "speak", message: "lunch", device: "kitchen" }]);
  assert.deepEqual(withoutIdentity(notifier.getLog()[0]), {
    mode: "speak",
    message: "lunch",
    urgent: false,
    source: "b",
    device: "kitchen",
    status: "sent",
  });
});

test("urgent notifications bypass quiet hours", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 0, 1, 23, 0, 0) });
  const notifier = new Notifier("22-8");
  const { speaker, calls } = fakeSpeaker();
  notifier.speaker = speaker;

  assert.deepEqual(
    await notifier.send({ mode: "announce", message: "smoke", urgent: true, source: "c" }),
    { status: "sent" },
  );

  assert.deepEqual(calls, [{ mode: "announce", message: "smoke", device: "kitchen" }]);
  assert.deepEqual(withoutIdentity(notifier.getLog()[0]), {
    mode: "announce",
    message: "smoke",
    urgent: true,
    source: "c",
    device: "kitchen",
    status: "sent",
  });
});

test("speaker Error rejections are rethrown and logged as errors", async () => {
  const notifier = new Notifier("");
  const boom = new Error("speaker offline");
  const { speaker } = fakeSpeaker({ rejectWith: boom });
  notifier.speaker = speaker;

  await assert.rejects(
    notifier.send({ mode: "speak", message: "fail", source: "d" }),
    (err) => err === boom,
  );

  assert.deepEqual(withoutIdentity(notifier.getLog()[0]), {
    mode: "speak",
    message: "fail",
    urgent: false,
    source: "d",
    device: "kitchen",
    status: "error",
    reason: "speaker offline",
  });
});

test("non-Error speaker rejections are rethrown and logged as errors", async () => {
  const notifier = new Notifier("");
  const { speaker } = fakeSpeaker({ rejectWith: "plain failure" });
  notifier.speaker = speaker;

  await assert.rejects(
    notifier.send({ mode: "announce", message: "fail", source: "e" }),
    (err) => err === "plain failure",
  );

  assert.deepEqual(withoutIdentity(notifier.getLog()[0]), {
    mode: "announce",
    message: "fail",
    urgent: false,
    source: "e",
    device: "kitchen",
    status: "error",
    reason: "plain failure",
  });
});

test("log is capped at 30 entries, newest first", async () => {
  const notifier = new Notifier("");
  const { speaker } = fakeSpeaker();
  notifier.speaker = speaker;

  for (let i = 0; i < 35; i++) {
    await notifier.send({ mode: "speak", message: `msg-${i}`, source: "cap" });
  }

  const log = notifier.getLog();
  assert.equal(log.length, 30);
  assert.equal(log[0].message, "msg-34");
  assert.equal(log[29].message, "msg-5");
});

test("mutating the array returned by getLog does not affect later calls", async () => {
  const notifier = new Notifier("");
  const { speaker } = fakeSpeaker();
  notifier.speaker = speaker;
  await notifier.send({ mode: "speak", message: "one", source: "imm" });

  const snapshot = notifier.getLog();
  snapshot.length = 0;
  snapshot.push(...notifier.getLog(), ...notifier.getLog());

  const fresh = notifier.getLog();
  assert.equal(fresh.length, 1);
  assert.equal(fresh[0].message, "one");
});

test("persists notification history to store and reloads it on restart", async () => {
  const store = createMemoryStore<NotificationLogEntry[]>();
  const first = new Notifier("", { store });
  first.speaker = fakeSpeaker().speaker;
  await first.send({ mode: "speak", message: "first", source: "http" });
  await first.send({ mode: "announce", message: "second", urgent: true, source: "mcp" });

  const reloaded = new Notifier("", { store });
  assert.deepEqual(
    reloaded.getLog().map((entry) => entry.message),
    ["second", "first"],
  );
});

test("delivers urgent notifications to both speaker and push sink, and skips push for non-urgent", async () => {
  const pushed: PushMessage[] = [];
  const notifier = new Notifier("", {
    push: { send: async (msg) => void pushed.push(msg) },
  });
  const { speaker, calls } = fakeSpeaker();
  notifier.speaker = speaker;

  await notifier.send({ mode: "speak", message: "routine", source: "http" });
  assert.equal(calls.length, 1);
  assert.equal(pushed.length, 0);

  await notifier.send({ mode: "announce", message: "water leak", urgent: true, source: "sensor" });
  assert.equal(calls.length, 2);
  assert.deepEqual(pushed, [{ message: "water leak", urgent: true, source: "sensor" }]);
});

test("delivers urgent notifications via push even when no speaker is configured or speaker fails", async (t) => {
  t.mock.method(console, "error", () => {});
  const pushed: PushMessage[] = [];
  const push = { send: async (msg: PushMessage) => void pushed.push(msg) };

  const pushOnly = new Notifier("", { push });
  assert.deepEqual(
    await pushOnly.send({ mode: "announce", message: "power out", urgent: true, source: "ups" }),
    { status: "sent" },
  );
  assert.equal(pushOnly.getLog()[0].device, "push");

  const brokenSpeaker = new Notifier("", { push });
  brokenSpeaker.speaker = fakeSpeaker({ rejectWith: new Error("alexa down") }).speaker;
  assert.deepEqual(
    await brokenSpeaker.send({
      mode: "announce",
      message: "doorbell",
      urgent: true,
      source: "cam",
    }),
    { status: "sent" },
  );
  assert.match(brokenSpeaker.getLog()[0].reason ?? "", /speaker failed.*alexa down/);
  assert.equal(pushed.length, 2);
});
