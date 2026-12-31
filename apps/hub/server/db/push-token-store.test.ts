import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { type AuthStore, PostgresAuthStore } from "./auth-store.js";
import { PostgresPushTokenStore } from "./push-token-store.js";
import { devicePushTokens, users } from "./schema.js";
import { openTestDb } from "./test-db.js";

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

test("PostgresPushTokenStore moves a token to whoever registered it last", async (t) => {
  const { db } = await openTestDb(t);
  const now = () => at(0);
  const auth = new PostgresAuthStore(db, now);
  const tokens = new PostgresPushTokenStore(db, now);
  const alice = await signIn(auth, "alice", "admin");
  const bob = await signIn(auth, "bob", "member");

  await tokens.upsertToken({ token: "phone", platform: "ios", deviceName: "iPhone", ...alice });
  await tokens.upsertToken({ token: "phone", platform: "ios", ...bob });
  assert.deepEqual(await tokens.listActiveRecipients(), [
    { token: "phone", userId: bob.userId, role: "member", groups: [], platform: "ios" },
  ]);
});

test("PostgresPushTokenStore deletes by owner, and in bulk for any owner", async (t) => {
  const { db } = await openTestDb(t);
  const now = () => at(0);
  const auth = new PostgresAuthStore(db, now);
  const tokens = new PostgresPushTokenStore(db, now);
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

test("PostgresPushTokenStore lists only enabled users with a live session", async (t) => {
  const { db } = await openTestDb(t);
  let nowMs = at(0);
  const auth = new PostgresAuthStore(db, () => nowMs);
  const tokens = new PostgresPushTokenStore(db, () => nowMs);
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

test("the push token table cascades, checks platforms and skips disabled users", async (t) => {
  const { db } = await openTestDb(t);
  const auth = new PostgresAuthStore(db);
  const tokens = new PostgresPushTokenStore(db);
  const count = async () => (await db.select().from(devicePushTokens)).length;
  const alice = await signIn(auth, "alice", "member");
  const bob = await signIn(auth, "bob", "member");
  await tokens.upsertToken({ token: "a", platform: "ios", ...alice });
  await tokens.upsertToken({ token: "b", platform: "ios", ...bob });

  await db.update(users).set({ disabledAt: new Date() }).where(eq(users.id, bob.userId));
  assert.deepEqual(
    (await tokens.listActiveRecipients()).map(({ token }) => token),
    ["a"],
  );

  await auth.revokeSessionById(alice.sessionId, alice.userId);
  assert.equal(await count(), 1);
  await db.delete(users).where(eq(users.id, bob.userId));
  assert.equal(await count(), 0);

  const carol = await signIn(auth, "carol", "member");
  await assert.rejects(tokens.upsertToken({ token: "c", platform: "web" as "ios", ...carol }));
});
