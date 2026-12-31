import assert from "node:assert/strict";
import { test } from "node:test";
import { createLogger, parseLogFormat, parseLogLevel } from "./logger.js";

const FIXED_NOW = () => new Date("2026-12-30T12:00:00.000Z");

test("parses LOG_LEVEL and LOG_FORMAT with safe defaults", () => {
  assert.equal(parseLogLevel(undefined), "info");
  assert.equal(parseLogLevel("DEBUG"), "debug");
  assert.equal(parseLogLevel("warn"), "warn");
  assert.equal(parseLogLevel("invalid"), "info");

  assert.equal(parseLogFormat(undefined), "text");
  assert.equal(parseLogFormat("JSON"), "json");
  assert.equal(parseLogFormat("pretty"), "text");
});

test("formats timestamped text logs with optional structured metadata", (t) => {
  const lines: string[] = [];
  t.mock.method(console, "log", (line: string) => lines.push(line));
  t.mock.method(console, "warn", (line: string) => lines.push(line));

  const log = createLogger("hub", { level: "info", format: "text", now: FIXED_NOW });
  log.info("listening on :8080");
  log.warn("slow request", { method: "GET", status: 200, durationMs: 1250 });

  assert.deepEqual(lines, [
    "2026-12-30T12:00:00.000Z INFO [hub] listening on :8080",
    '2026-12-30T12:00:00.000Z WARN [hub] slow request {"method":"GET","status":200,"durationMs":1250}',
  ]);
});

test("formats structured JSON logs when LOG_FORMAT=json", (t) => {
  const lines: string[] = [];
  t.mock.method(console, "error", (line: string) => lines.push(line));

  const log = createLogger("db", {
    env: { LOG_LEVEL: "debug", LOG_FORMAT: "json" },
    now: FIXED_NOW,
  });
  log.error("query failed", { code: "ECONNREFUSED", retries: 2 });

  assert.equal(lines.length, 1);
  assert.deepEqual(JSON.parse(lines[0]), {
    time: "2026-12-30T12:00:00.000Z",
    level: "error",
    component: "db",
    msg: "query failed",
    code: "ECONNREFUSED",
    retries: 2,
  });
});

test("filters messages below the configured LOG_LEVEL", (t) => {
  const calls: string[] = [];
  t.mock.method(console, "debug", () => calls.push("debug"));
  t.mock.method(console, "log", () => calls.push("info"));
  t.mock.method(console, "warn", () => calls.push("warn"));
  t.mock.method(console, "error", () => calls.push("error"));

  const warnOnly = createLogger("test", { env: { LOG_LEVEL: "warn" }, now: FIXED_NOW });
  warnOnly.debug("a");
  warnOnly.info("b");
  warnOnly.warn("c");
  warnOnly.error("d");
  assert.deepEqual(calls, ["warn", "error"]);

  calls.length = 0;
  const debugAll = createLogger("test", { env: { LOG_LEVEL: "debug" }, now: FIXED_NOW });
  debugAll.debug("a");
  debugAll.info("b");
  debugAll.warn("c");
  debugAll.error("d");
  assert.deepEqual(calls, ["debug", "info", "warn", "error"]);
});
