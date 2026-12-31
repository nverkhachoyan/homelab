import assert from "node:assert/strict";
import { test } from "node:test";
import { DrizzleQueryError } from "drizzle-orm";
import { sanitizeReturnTo } from "./auth-routes.js";
import { errorMessage } from "./errors.js";
import { isUuid } from "./id.js";
import { createLogger } from "./logger.js";
import { createShutdownHandler } from "./shutdown.js";
import { WriteQueue } from "./write-queue.js";

test("errorMessage unwraps DrizzleQueryError without leaking SQL or parameters", () => {
  const secretErr = new DrizzleQueryError(
    'insert into "kv_store" ("key", "value") values ($1, $2)',
    ["alexa-auth", { cookie: "top-secret-session-cookie" }],
    Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505" }),
  );
  const message = errorMessage(secretErr);
  assert.equal(message, "duplicate key value violates unique constraint");
  assert.doesNotMatch(message, /top-secret-session-cookie/);
  assert.doesNotMatch(message, /insert into/);

  const codeOnlyErr = new DrizzleQueryError(
    "select 1",
    ["secret-param"],
    Object.assign(new Error(""), { code: "ECONNRESET" }),
  );
  assert.equal(errorMessage(codeOnlyErr), "ECONNRESET");

  const causeLessErr = new DrizzleQueryError("select 1", ["secret-param"]);
  assert.equal(errorMessage(causeLessErr), "database query failed");
});

test("WriteQueue serializes writes, isolates errors, and supports bounded flush", async (t) => {
  const warnings: string[] = [];
  t.mock.method(console, "warn", (line: string) => warnings.push(String(line)));

  const queue = new WriteQueue(createLogger("test-queue"));
  const order: string[] = [];

  queue.enqueue("first write", async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
    order.push("first");
  });
  queue.enqueue("failing write", async () => {
    order.push("fail");
    throw new Error("boom");
  });
  queue.enqueue("third write", async () => {
    order.push("third");
  });

  await queue.flush();
  assert.deepEqual(order, ["first", "fail", "third"]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /failed failing write: boom/);

  // Bounded flush returns promptly even if a write is stalled.
  let release!: () => void;
  queue.enqueue(
    "stalled write",
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  const started = Date.now();
  await queue.flush(20);
  assert.ok(Date.now() - started < 500);
  release();
  await queue.flush();
});

test("isUuid validates canonical UUID strings", () => {
  assert.equal(isUuid("550e8400-e29b-41d4-a716-446655440000"), true);
  assert.equal(isUuid("550E8400-E29B-41D4-A716-446655440000"), true);
  assert.equal(isUuid("not-a-uuid"), false);
  assert.equal(isUuid(""), false);
  assert.equal(isUuid("550e8400-e29b-41d4-a716-44665544000"), false);
});

test("sanitizeReturnTo blocks open redirects via protocol-relative, backslash, and control chars", () => {
  assert.equal(sanitizeReturnTo("/#devices"), "/#devices");
  assert.equal(sanitizeReturnTo("/admin?tab=users"), "/admin?tab=users");
  assert.equal(sanitizeReturnTo(undefined), "/");
  assert.equal(sanitizeReturnTo("https://evil.com"), "/");
  assert.equal(sanitizeReturnTo("//evil.com"), "/");
  assert.equal(sanitizeReturnTo("/\\evil.com"), "/");
  assert.equal(sanitizeReturnTo("/\t/evil.com"), "/");
  assert.equal(sanitizeReturnTo("/\n/evil.com"), "/");
  assert.equal(sanitizeReturnTo("/\r/evil.com"), "/");
  // Dot-segment collapse must not produce protocol-relative URLs.
  assert.equal(sanitizeReturnTo("/.//evil.com"), "/");
  assert.equal(sanitizeReturnTo("/..//evil.com/x"), "/");
  assert.equal(sanitizeReturnTo("/%2e//evil.com"), "/");
  assert.equal(sanitizeReturnTo("/a/..//evil.com"), "/");
});

test("createShutdownHandler runs stopServices after drain timeout and enforces hard exit backstop", async (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", () => {});

  // 1. Stalled open connection: drain timeout forces closeAllConnections and still runs stopServices().
  let closeAllCalled = false;
  let stopCalls = 0;
  let exitCode: number | undefined;
  const exited = new Promise<void>((resolve) => {
    const shutdown = createShutdownHandler({
      server: {
        close: () => {
          // Never resolves on its own (simulates a stalled request).
        },
        closeAllConnections: () => {
          closeAllCalled = true;
        },
      },
      log: createLogger("test-shutdown"),
      drainTimeoutMs: 20,
      forceTimeoutMs: 200,
      stopServices: async () => {
        stopCalls += 1;
      },
      exit: (code) => {
        exitCode = code;
        resolve();
      },
    });
    shutdown("SIGTERM");
  });
  await exited;
  assert.equal(closeAllCalled, true);
  assert.equal(stopCalls, 1);
  assert.equal(exitCode, 1);

  // 2. Hung stopServices(): hard forceTimeout still triggers exit(1).
  let hardExitCode: number | undefined;
  const hardExited = new Promise<void>((resolve) => {
    const shutdown = createShutdownHandler({
      server: {
        close: (cb) => cb(),
      },
      log: createLogger("test-shutdown"),
      drainTimeoutMs: 10,
      forceTimeoutMs: 30,
      stopServices: () => new Promise<void>(() => {}),
      exit: (code) => {
        hardExitCode = code;
        resolve();
      },
    });
    shutdown("SIGINT");
  });
  await hardExited;
  assert.equal(hardExitCode, 1);

  // 3. Rejecting stopServices() logs the error and exits with code 1.
  const errors: string[] = [];
  t.mock.method(console, "error", (line: string) => errors.push(String(line)));
  let failExitCode: number | undefined;
  const failExited = new Promise<void>((resolve) => {
    const shutdown = createShutdownHandler({
      server: { close: (cb) => cb() },
      log: createLogger("test-shutdown"),
      drainTimeoutMs: 50,
      forceTimeoutMs: 200,
      stopServices: async () => {
        throw new Error("db close failed");
      },
      exit: (code) => {
        failExitCode = code;
        resolve();
      },
    });
    shutdown("SIGTERM");
  });
  await failExited;
  assert.equal(failExitCode, 1);
  assert.ok(errors.some((line) => line.includes("db close failed")));
});
