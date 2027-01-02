import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type TestContext, test } from "node:test";
import { eq } from "drizzle-orm";
import { type AuthStore, hashSecretToken, PostgresAuthStore } from "./auth-store.js";
import { resolveMigrationsFolder, runMigrations } from "./migrations.js";
import { PostgresPushTokenStore, type PushCapability } from "./push-token-store.js";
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
    {
      token: "phone",
      userId: bob.userId,
      role: "member",
      groups: [],
      platform: "ios",
      capabilities: [],
    },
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

test("registration returns a snapshot token and stores only its hash", async (t) => {
  const { db } = await openTestDb(t);
  const auth = new PostgresAuthStore(db);
  const tokens = new PostgresPushTokenStore(db);
  const alice = await signIn(auth, "alice", "member");

  const { snapshotToken } = await tokens.upsertToken({ token: "a", platform: "ios", ...alice });
  assert.equal(Buffer.from(snapshotToken, "base64url").length, 32);
  const [row] = await db.select().from(devicePushTokens);
  assert.equal(row.snapshotTokenHash, hashSecretToken(snapshotToken));
  assert.ok(!Object.values(row).includes(snapshotToken));
});

test("validateSnapshotToken returns the device of a live session", async (t) => {
  const { db } = await openTestDb(t);
  const auth = new PostgresAuthStore(db);
  const tokens = new PostgresPushTokenStore(db);
  const user = await auth.upsertUserFromOidc({
    sub: "alice",
    name: "alice",
    role: "admin",
    groups: ["family"],
  });
  const { sessionId } = await auth.createSession({
    userId: user.id,
    kind: "bearer",
    ttlMs: 60_000,
  });
  const alice = { userId: user.id, sessionId };
  const ios = await tokens.upsertToken({ token: "a", platform: "ios", ...alice });
  const android = await tokens.upsertToken({ token: "b", platform: "android", ...alice });

  const device = { userId: user.id, role: "admin", groups: ["family"] };
  assert.deepEqual(await tokens.validateSnapshotToken(ios.snapshotToken), {
    ...device,
    platform: "ios",
  });
  assert.deepEqual(await tokens.validateSnapshotToken(android.snapshotToken), {
    ...device,
    platform: "android",
  });
  for (const unknown of ["", "unknown", hashSecretToken(ios.snapshotToken), undefined]) {
    assert.equal(await tokens.validateSnapshotToken(unknown as string), null);
  }
});

test("a snapshot token stops working as soon as its device may no longer see", async (t) => {
  const { db } = await openTestDb(t);
  let nowMs = at(0);
  const auth = new PostgresAuthStore(db, () => nowMs);
  const tokens = new PostgresPushTokenStore(db, () => nowMs);
  const register = async (token: string, minutes = 60) => {
    const owner = await signIn(auth, token, "member", minutes);
    const { snapshotToken } = await tokens.upsertToken({ token, platform: "ios", ...owner });
    return { ...owner, snapshotToken };
  };
  const works = async (token: string) => (await tokens.validateSnapshotToken(token)) !== null;

  const deleted = await register("deleted");
  const revoked = await register("revoked");
  const expired = await register("expired", 5);
  const disabled = await register("disabled");
  const renewed = await register("renewed");
  for (const device of [deleted, revoked, expired, disabled, renewed]) {
    assert.equal(await works(device.snapshotToken), true);
  }

  await tokens.deleteToken("deleted", deleted.userId);
  assert.equal(await works(deleted.snapshotToken), false);

  await auth.revokeSessionByToken(revoked.sessionToken);
  assert.equal(await works(revoked.snapshotToken), false);

  nowMs = at(5);
  assert.equal(await works(expired.snapshotToken), false);

  await db.update(users).set({ disabledAt: new Date() }).where(eq(users.id, disabled.userId));
  assert.equal(await works(disabled.snapshotToken), false);

  assert.equal(await works(renewed.snapshotToken), true);
  const next = await tokens.upsertToken({ token: "renewed", platform: "ios", ...renewed });
  assert.equal(await works(renewed.snapshotToken), false);
  assert.equal(await works(next.snapshotToken), true);
});

/** A migrations folder that ends at `lastIndex`, as an older hub shipped it. */
function migrationsUpTo(t: TestContext, lastIndex: number): string {
  const source = resolveMigrationsFolder();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "hub-migrations-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const journal = JSON.parse(fs.readFileSync(path.join(source, "meta", "_journal.json"), "utf8"));
  const entries = journal.entries.filter(({ idx }: { idx: number }) => idx <= lastIndex);
  fs.mkdirSync(path.join(folder, "meta"));
  fs.writeFileSync(
    path.join(folder, "meta", "_journal.json"),
    JSON.stringify({ ...journal, entries }),
  );
  for (const { tag } of entries) {
    fs.copyFileSync(path.join(source, `${tag}.sql`), path.join(folder, `${tag}.sql`));
  }
  return folder;
}

test("devices registered before snapshot tokens survive the migration", async (t) => {
  const { db, pg } = await openTestDb(t, { migrate: false });
  await runMigrations(db, { migrationsFolder: migrationsUpTo(t, 4) });
  const userId = "00000000-0000-4000-8000-000000000001";
  const sessionId = "00000000-0000-4000-8000-000000000002";
  await pg.exec(`
    INSERT INTO users (id, oidc_sub, name) VALUES ('${userId}', 'alice', 'alice');
    INSERT INTO sessions (id, token_hash, user_id, kind, expires_at)
      VALUES ('${sessionId}', 'hash', '${userId}', 'bearer', now() + interval '1 hour');
    INSERT INTO device_push_tokens (token, user_id, session_id, platform)
      VALUES ('old', '${userId}', '${sessionId}', 'ios'),
             ('older', '${userId}', '${sessionId}', 'android');
  `);

  await runMigrations(db);
  const tokens = new PostgresPushTokenStore(db);
  const rows = await db.select().from(devicePushTokens);
  assert.deepEqual(
    rows.map(({ snapshotTokenHash }) => snapshotTokenHash),
    [null, null],
  );
  assert.equal((await tokens.listActiveRecipients()).length, 2);

  const { snapshotToken } = await tokens.upsertToken({
    token: "old",
    platform: "ios",
    userId,
    sessionId,
  });
  assert.equal((await tokens.validateSnapshotToken(snapshotToken))?.userId, userId);
});

test("registration replaces a device's capabilities, sorted and without repeats", async (t) => {
  const { db } = await openTestDb(t);
  const auth = new PostgresAuthStore(db);
  const tokens = new PostgresPushTokenStore(db);
  const alice = await signIn(auth, "alice", "member");
  const register = (capabilities?: PushCapability[]) =>
    tokens.upsertToken({ token: "a", platform: "android", capabilities, ...alice });
  const listed = async () => (await tokens.listActiveRecipients())[0].capabilities;
  const stored = async () => (await db.select().from(devicePushTokens))[0].pushCapabilities;

  await register(["android-native-fcm", "actions-v1", "android-native-fcm"]);
  assert.deepEqual(await stored(), ["actions-v1", "android-native-fcm"]);
  assert.deepEqual(await listed(), ["actions-v1", "android-native-fcm"]);

  await register(["actions-v1"]);
  assert.deepEqual(await listed(), ["actions-v1"]);

  // An older build, installed over a newer one, says nothing.
  await register();
  assert.deepEqual(await stored(), []);

  // A newer hub may have saved a name that this one does not know.
  await db.update(devicePushTokens).set({ pushCapabilities: ["from-the-future", "actions-v1"] });
  assert.deepEqual(await listed(), ["actions-v1"]);
});

test("devices registered before capabilities survive the migration", async (t) => {
  const { db, pg } = await openTestDb(t, { migrate: false });
  await runMigrations(db, { migrationsFolder: migrationsUpTo(t, 5) });
  const userId = "00000000-0000-4000-8000-000000000001";
  const sessionId = "00000000-0000-4000-8000-000000000002";
  const insert = (token: string) =>
    pg.exec(`
      INSERT INTO device_push_tokens (token, user_id, session_id, platform)
        VALUES ('${token}', '${userId}', '${sessionId}', 'ios');
    `);
  await pg.exec(`
    INSERT INTO users (id, oidc_sub, name) VALUES ('${userId}', 'alice', 'alice');
    INSERT INTO sessions (id, token_hash, user_id, kind, expires_at)
      VALUES ('${sessionId}', 'hash', '${userId}', 'bearer', now() + interval '1 hour');
  `);
  await insert("before");

  await runMigrations(db);
  // The previous hub keeps writing rows without the column while the new one rolls out.
  await insert("during");

  const tokens = new PostgresPushTokenStore(db);
  assert.deepEqual(
    (await tokens.listActiveRecipients()).map(({ token, capabilities }) => [token, capabilities]),
    [
      ["before", []],
      ["during", []],
    ],
  );
});
