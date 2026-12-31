import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { type AuthStore, MemoryAuthStore, PostgresAuthStore } from "./auth-store.js";
import type { DbPool, SqlExecutor } from "./client.js";
import { runMigrations } from "./migrations.js";
import {
  MemoryPushTokenStore,
  PostgresPushTokenStore,
  type PushTokenStore,
} from "./push-token-store.js";

async function openDatabase(t: TestContext): Promise<DbPool> {
  const pg = await PGlite.create();
  t.after(() => pg.close());
  const executor = (client: Pick<PGlite, "query" | "exec">): SqlExecutor => ({
    async query<Row>(text: string, values?: readonly unknown[]) {
      // Like node-postgres, only a query without values may hold several statements.
      if (!values) {
        const results = await client.exec(text);
        const last = results[results.length - 1];
        return { rows: (last?.rows ?? []) as Row[], rowCount: last?.affectedRows ?? 0 };
      }
      const { rows, affectedRows } = await client.query<Row>(text, [...values]);
      return { rows, rowCount: affectedRows ?? rows.length };
    },
  });
  return {
    ...executor(pg),
    withTransaction: (run) =>
      pg.transaction((tx) => run(executor(tx as unknown as PGlite))) as ReturnType<typeof run>,
    close: () => pg.close(),
  };
}

const at = (minutes: number) => Date.parse("2026-12-27T12:00:00Z") + minutes * 60_000;

async function signIn(auth: AuthStore, name: string, role: "admin" | "member", minutes = 60) {
  const user = await auth.upsertUserFromOidc({ sub: name, name, role });
  const session = await auth.createSession({
    userId: user.id,
    kind: "bearer",
    ttlMs: minutes * 60_000,
  });
  return { userId: user.id, sessionId: session.sessionId, sessionToken: session.token };
}

type OpenStores = (
  t: TestContext,
  now: () => number,
) => Promise<{ auth: AuthStore; tokens: PushTokenStore }>;

const openStores: Record<string, OpenStores> = {
  Postgres: async (t, now) => {
    const db = await openDatabase(t);
    await runMigrations(db);
    return { auth: new PostgresAuthStore(db, now), tokens: new PostgresPushTokenStore(db, now) };
  },
  Memory: async (_t, now) => {
    const auth = new MemoryAuthStore(now);
    return { auth, tokens: new MemoryPushTokenStore(auth) };
  },
};

for (const [name, open] of Object.entries(openStores)) {
  test(`${name}PushTokenStore moves a token to whoever registered it last`, async (t) => {
    const { auth, tokens } = await open(t, () => at(0));
    const alice = await signIn(auth, "alice", "admin");
    const bob = await signIn(auth, "bob", "member");

    await tokens.upsertToken({ token: "phone", platform: "ios", deviceName: "iPhone", ...alice });
    await tokens.upsertToken({ token: "phone", platform: "ios", ...bob });
    assert.deepEqual(await tokens.listActiveRecipients(), [
      { token: "phone", userId: bob.userId, role: "member", groups: [], platform: "ios" },
    ]);
  });

  test(`${name}PushTokenStore deletes by owner, and in bulk for any owner`, async (t) => {
    const { auth, tokens } = await open(t, () => at(0));
    const alice = await signIn(auth, "alice", "admin");
    const bob = await signIn(auth, "bob", "member");
    await tokens.upsertToken({ token: "a", platform: "ios", ...alice });
    await tokens.upsertToken({ token: "b", platform: "android", ...bob });
    await tokens.upsertToken({ token: "c", platform: "android", ...bob });

    assert.equal(await tokens.deleteToken("a", bob.userId), false);
    assert.equal(await tokens.deleteToken("c", bob.userId), true);
    const listed = async () => (await tokens.listActiveRecipients()).map(({ token }) => token);
    assert.deepEqual((await listed()).sort(), ["a", "b"]);

    assert.equal(await tokens.deleteTokens([]), 0);
    assert.equal(await tokens.deleteTokens(["a", "b", "unknown"]), 2);
    assert.deepEqual(await listed(), []);
  });

  test(`${name}PushTokenStore lists only enabled users with a live session`, async (t) => {
    let nowMs = at(0);
    const { auth, tokens } = await open(t, () => nowMs);
    const people = {
      kept: await signIn(auth, "kept", "member"),
      expired: await signIn(auth, "expired", "member", 5),
      signedOut: await signIn(auth, "signedOut", "member"),
      disabled: await signIn(auth, "disabled", "admin"),
    };
    for (const [token, owner] of Object.entries(people)) {
      await tokens.upsertToken({ token, platform: "ios", ...owner });
    }
    assert.equal((await tokens.listActiveRecipients()).length, 4);

    nowMs = at(10);
    await auth.revokeSessionByToken(people.signedOut.sessionToken);
    await auth.setUserDisabled(people.disabled.userId, true);
    const active = await tokens.listActiveRecipients();
    assert.deepEqual(
      active.map(({ token }) => token),
      ["kept"],
    );
  });
}

test("the push token table cascades, checks platforms and skips disabled users", async (t) => {
  const db = await openDatabase(t);
  assert.deepEqual(await runMigrations(db), [1, 2, 3, 4]);
  assert.deepEqual(await runMigrations(db), []);
  const applied = await db.query("SELECT name FROM schema_migrations WHERE version = 3");
  assert.deepEqual(applied.rows, [{ name: "device_push_tokens" }]);

  const auth = new PostgresAuthStore(db);
  const tokens = new PostgresPushTokenStore(db);
  const count = async () => (await db.query("SELECT token FROM device_push_tokens")).rows.length;
  const alice = await signIn(auth, "alice", "member");
  const bob = await signIn(auth, "bob", "member");
  await tokens.upsertToken({ token: "a", platform: "ios", ...alice });
  await tokens.upsertToken({ token: "b", platform: "ios", ...bob });

  await db.query("UPDATE users SET disabled_at = now() WHERE id = $1", [bob.userId]);
  assert.deepEqual(
    (await tokens.listActiveRecipients()).map(({ token }) => token),
    ["a"],
  );

  await auth.revokeSessionById(alice.sessionId, alice.userId);
  assert.equal(await count(), 1);
  await db.query("DELETE FROM users WHERE id = $1", [bob.userId]);
  assert.equal(await count(), 0);

  const carol = await signIn(auth, "carol", "member");
  await assert.rejects(tokens.upsertToken({ token: "c", platform: "web" as "ios", ...carol }));
});
