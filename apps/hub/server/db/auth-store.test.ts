import assert from "node:assert/strict";
import { test } from "node:test";
import { hashSecretToken, MemoryAuthStore, PostgresAuthStore } from "./auth-store.js";
import type { DbPool, QueryResult, SqlExecutor } from "./client.js";
import { runMigrations } from "./migrations.js";

test("runMigrations applies pending migrations in version order and is idempotent", async () => {
  const applied = new Set<number>();
  const statements: string[] = [];

  const executor: SqlExecutor = {
    async query<Row = Record<string, unknown>>(
      text: string,
      values?: readonly unknown[],
    ): Promise<QueryResult<Row>> {
      statements.push(text.trim());
      if (text.includes("SELECT version FROM schema_migrations")) {
        return {
          rows: [...applied].sort((a, b) => a - b).map((version) => ({ version }) as Row),
          rowCount: applied.size,
        };
      }
      if (text.includes("INSERT INTO schema_migrations")) {
        applied.add(Number(values?.[0]));
      }
      return { rows: [], rowCount: 1 };
    },
  };

  const db: DbPool = {
    query: executor.query,
    withTransaction: (fn) => fn(executor),
    close: async () => {},
  };

  const sample = [
    { version: 2, name: "second", sql: "CREATE TABLE two (id int);" },
    { version: 1, name: "first", sql: "CREATE TABLE one (id int);" },
  ];

  assert.deepEqual(await runMigrations(db, sample), [1, 2]);
  assert.deepEqual(await runMigrations(db, sample), []);
  assert.ok(
    statements.indexOf("CREATE TABLE one (id int);") <
      statements.indexOf("CREATE TABLE two (id int);"),
  );
});

test("MemoryAuthStore handles OIDC user upserts, sliding sessions, revocation, and handoff codes", async () => {
  let nowMs = Date.parse("2026-12-27T12:00:00Z");
  const store = new MemoryAuthStore(() => nowMs);

  const created = await store.upsertUserFromOidc({
    sub: "oidc-sub-1",
    email: "alice@example.com",
    name: "Alice",
    role: "member",
  });
  const promoted = await store.upsertUserFromOidc({
    sub: "oidc-sub-1",
    email: "alice@example.com",
    name: "Alice Admin",
    role: "admin",
  });
  assert.equal(promoted.id, created.id);
  assert.equal(promoted.role, "admin");
  assert.equal(promoted.name, "Alice Admin");

  const ttlMs = 7 * 24 * 60 * 60_000;
  const session = await store.createSession({
    userId: created.id,
    kind: "cookie",
    deviceName: "Safari on iPhone",
    ttlMs,
  });

  // Kind isolation: cookie token cannot validate as bearer session.
  assert.equal(await store.validateSession(session.token, { kind: "bearer" }), null);

  const valid = await store.validateSession(session.token, {
    kind: "cookie",
    slidingTtlMs: ttlMs,
  });
  assert.equal(valid?.user.id, created.id);
  assert.equal(valid?.user.role, "admin");
  assert.equal(valid?.expiresAt.getTime(), nowMs + ttlMs);

  // Sliding expiry extends once >1 hour has elapsed.
  nowMs += 2 * 60 * 60_000;
  const slid = await store.validateSession(session.token, {
    kind: "cookie",
    slidingTtlMs: ttlMs,
  });
  assert.equal(slid?.expiresAt.getTime(), nowMs + ttlMs);

  // Sessions list marks current session and revokes by ID scoped to user.
  const list = await store.listUserSessions(created.id, session.sessionId);
  assert.equal(list.length, 1);
  assert.equal(list[0].current, true);
  assert.equal(list[0].deviceName, "Safari on iPhone");
  assert.equal(await store.revokeSessionById(session.sessionId, "other-user"), false);
  assert.equal(await store.revokeSessionById(session.sessionId, created.id), true);
  assert.equal(await store.validateSession(session.token, { kind: "cookie" }), null);

  // Single-use mobile handoff code.
  const code = await store.createHandoffCode({
    userId: created.id,
    deviceName: "Expo iOS",
    ttlMs: 60_000,
  });
  const firstConsume = await store.consumeHandoffCode(code);
  assert.equal(firstConsume?.user.id, created.id);
  assert.equal(firstConsume?.deviceName, "Expo iOS");
  assert.equal(await store.consumeHandoffCode(code), null);

  // Disabled users cannot validate sessions or consume handoff codes.
  const s2 = await store.createSession({ userId: created.id, kind: "bearer", ttlMs });
  store.disableUser(created.id);
  assert.equal(await store.validateSession(s2.token, { kind: "bearer" }), null);
});

test("PostgresAuthStore hashes session tokens before sending queries", async () => {
  const calls: Array<{ text: string; values?: readonly unknown[] }> = [];
  const fakeDb: SqlExecutor = {
    async query<Row = Record<string, unknown>>(text: string, values?: readonly unknown[]) {
      calls.push({ text, values });
      if (text.includes("INSERT INTO sessions")) {
        return { rows: [{ id: "sess-uuid-1" } as Row], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  const store = new PostgresAuthStore(fakeDb, () => 1_700_000_000_000);
  const created = await store.createSession({
    userId: "user-uuid-1",
    kind: "cookie",
    deviceName: "Chrome",
    ttlMs: 3_600_000,
  });

  assert.equal(created.sessionId, "sess-uuid-1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].values?.[0], hashSecretToken(created.token));
  assert.notEqual(calls[0].values?.[0], created.token);
});
