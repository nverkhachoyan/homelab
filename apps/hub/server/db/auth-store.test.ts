import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { syncPocketId } from "../pocket-id.js";
import { hashSecretToken, PostgresAuthStore } from "./auth-store.js";
import { withStartupLock } from "./client.js";
import { LEGACY_MIGRATIONS, resolveMigrationsFolder, runMigrations } from "./migrations.js";
import { activityEvents, devicePushTokens, kvStore, sessions, users } from "./schema.js";
import { openTestDb } from "./test-db.js";

async function applyLegacyMigrations(
  pg: Awaited<ReturnType<typeof openTestDb>>["pg"],
  maxVersion: number,
): Promise<void> {
  await pg.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
  for (const m of LEGACY_MIGRATIONS) {
    if (m.version > maxVersion) continue;
    await pg.exec(m.sql);
    await pg.query("INSERT INTO schema_migrations (version, name) VALUES ($1, $2)", [
      m.version,
      m.name,
    ]);
  }
}

test("runMigrations applies Drizzle migrations to a fresh database and is idempotent", async (t) => {
  const { db } = await openTestDb(t, { migrate: false });

  const first = await runMigrations(db);
  assert.equal(first.baselined, false);
  assert.ok(first.appliedCount >= 1);

  const second = await runMigrations(db);
  assert.equal(second.baselined, false);
  assert.equal(second.appliedCount, 0);
});

test("runMigrations upgrades an existing legacy v1-v4 database without data loss", async (t) => {
  const { pg, db } = await openTestDb(t, { migrate: false });
  await applyLegacyMigrations(pg, 4);

  const insertedUser = await pg.query<{ id: string }>(
    `INSERT INTO users (oidc_sub, email, name, role, oidc_groups)
     VALUES ('legacy-sub', 'legacy@example.com', 'Legacy User', 'admin', ARRAY['admins'])
     RETURNING id`,
  );
  const userId = insertedUser.rows[0].id;
  await pg.query(
    `INSERT INTO kv_store (key, value) VALUES ('alexa-auth', '{"cookie":"kept"}'::jsonb)`,
  );
  await pg.query(
    `INSERT INTO activity_events (id, occurred_at, source, category, title, tone)
     VALUES ('act-legacy', '2026-12-27T10:00:00Z', 'matter', 'home', 'Existing event', 'ok')`,
  );

  const first = await runMigrations(db);
  assert.equal(first.baselined, true);
  assert.ok(first.appliedCount >= 1);

  // Repeat runs must be idempotent and skip baselining.
  const second = await runMigrations(db);
  assert.equal(second.baselined, false);
  assert.equal(second.appliedCount, 0);

  // All pre-existing rows must remain intact and queryable via Drizzle.
  const foundUsers = await db.select().from(users).where(eq(users.id, userId));
  assert.equal(foundUsers.length, 1);
  assert.deepEqual(foundUsers[0].oidcGroups, ["admins"]);

  const foundKv = await db.select().from(kvStore).where(eq(kvStore.key, "alexa-auth"));
  assert.deepEqual(foundKv[0]?.value, { cookie: "kept" });

  const foundActivity = await db
    .select()
    .from(activityEvents)
    .where(eq(activityEvents.id, "act-legacy"));
  assert.equal(foundActivity[0]?.title, "Existing event");

  // Subsequent Drizzle migrations apply cleanly on top of a baselined legacy database.
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-drizzle-upgrade-"));
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
  fs.cpSync(resolveMigrationsFolder(), tempDir, { recursive: true });

  const journalPath = path.join(tempDir, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
    entries: Array<{
      idx: number;
      version: string;
      when: number;
      tag: string;
      breakpoints: boolean;
    }>;
  };
  const nextWhen = (journal.entries.at(-1)?.when ?? Date.now()) + 1000;
  journal.entries.push({
    idx: journal.entries.length,
    version: "7",
    when: nextWhen,
    tag: "9999_followup_test",
    breakpoints: true,
  });
  fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2));
  fs.writeFileSync(
    path.join(tempDir, "9999_followup_test.sql"),
    'CREATE TABLE "upgrade_smoke_check" ("id" text PRIMARY KEY NOT NULL);',
  );

  const followup = await runMigrations(db, { migrationsFolder: tempDir });
  assert.equal(followup.baselined, false);
  assert.equal(followup.appliedCount, 1);

  const check = await db.execute(sql`SELECT to_regclass('public.upgrade_smoke_check') AS tbl`);
  assert.equal(check.rows[0]?.tbl, "upgrade_smoke_check");
});

test("runMigrations completes pre-v4 legacy databases before baselining", async (t) => {
  const { pg, db } = await openTestDb(t, { migrate: false });
  await applyLegacyMigrations(pg, 3);

  const result = await runMigrations(db);
  assert.equal(result.baselined, true);

  const store = new PostgresAuthStore(db);
  const created = await store.upsertUserFromOidc({
    sub: "sub-after-v3",
    name: "Upgraded",
    role: "member",
    groups: ["family"],
  });
  assert.deepEqual(created.groups, ["family"]);
});

test("PostgresAuthStore handles OIDC upserts, token hashing, sliding sessions, revocation, groups, and handoff codes", async (t) => {
  const { db } = await openTestDb(t);
  let nowMs = Date.parse("2026-12-27T12:00:00Z");
  const store = new PostgresAuthStore(db, () => nowMs);

  const created = await store.upsertUserFromOidc({
    sub: "oidc-sub-1",
    email: "alice@example.com",
    name: "Alice",
    role: "member",
    groups: ["family"],
  });
  const promoted = await store.upsertUserFromOidc({
    sub: "oidc-sub-1",
    email: "alice@example.com",
    name: "Alice Admin",
    role: "admin",
    groups: ["admins", "family"],
  });
  assert.equal(promoted.id, created.id);
  assert.equal(promoted.role, "admin");
  assert.equal(promoted.name, "Alice Admin");
  assert.deepEqual(promoted.groups, ["admins", "family"]);

  const ttlMs = 7 * 24 * 60 * 60_000;
  const session = await store.createSession({
    userId: created.id,
    kind: "cookie",
    deviceName: "Safari on iPhone",
    ttlMs,
  });

  // Session tokens are stored hashed, never in plaintext.
  const storedSession = await db
    .select({ tokenHash: sessions.tokenHash })
    .from(sessions)
    .where(eq(sessions.id, session.sessionId));
  assert.equal(storedSession[0]?.tokenHash, hashSecretToken(session.token));
  assert.notEqual(storedSession[0]?.tokenHash, session.token);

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

  // Group sync updates changed memberships and skips unchanged ones.
  assert.equal(
    await store.syncUserGroupsByOidcSub(
      new Map([["oidc-sub-1", { groups: ["admins", "family"], role: "admin" }]]),
    ),
    0,
  );
  assert.equal(
    await store.syncUserGroupsByOidcSub(
      new Map([["oidc-sub-1", { groups: ["guests"], role: "member" }]]),
    ),
    1,
  );

  // Sessions list marks current session and revokes by ID scoped to user.
  const other = await store.upsertUserFromOidc({ sub: "other", name: "Other", role: "member" });
  const list = await store.listUserSessions(created.id, session.sessionId);
  assert.equal(list.length, 1);
  assert.equal(list[0].current, true);
  assert.equal(list[0].deviceName, "Safari on iPhone");
  assert.equal(await store.revokeSessionById(session.sessionId, other.id), false);
  assert.equal(await store.revokeSessionById(session.sessionId, created.id), true);
  assert.equal(await store.validateSession(session.token, { kind: "cookie" }), null);

  // Single-use mobile handoff code (legacy without PKCE).
  const code = await store.createHandoffCode({
    userId: created.id,
    deviceName: "Expo iOS",
    ttlMs: 60_000,
  });
  const firstConsume = await store.consumeHandoffCode(code);
  assert.equal(firstConsume?.user.id, created.id);
  assert.equal(firstConsume?.deviceName, "Expo iOS");
  assert.equal(await store.consumeHandoffCode(code), null);

  // Legacy handoff code rejects an unexpected codeVerifier (prevents downgrade).
  const legacyCode = await store.createHandoffCode({ userId: created.id, ttlMs: 60_000 });
  const unexpectedVerifier = crypto.randomBytes(32).toString("base64url");
  assert.equal(await store.consumeHandoffCode(legacyCode, unexpectedVerifier), null);

  // PKCE-bound handoff code requires a matching S256 codeVerifier.
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const pkceCodeOk = await store.createHandoffCode({
    userId: created.id,
    deviceName: "PKCE iPhone",
    codeChallenge: challenge,
    ttlMs: 60_000,
  });
  const pkceConsume = await store.consumeHandoffCode(pkceCodeOk, verifier);
  assert.equal(pkceConsume?.user.id, created.id);
  assert.equal(pkceConsume?.deviceName, "PKCE iPhone");

  const pkceCodeMissing = await store.createHandoffCode({
    userId: created.id,
    codeChallenge: challenge,
    ttlMs: 60_000,
  });
  assert.equal(await store.consumeHandoffCode(pkceCodeMissing), null);

  const pkceCodeWrong = await store.createHandoffCode({
    userId: created.id,
    codeChallenge: challenge,
    ttlMs: 60_000,
  });
  assert.equal(
    await store.consumeHandoffCode(pkceCodeWrong, crypto.randomBytes(32).toString("base64url")),
    null,
  );

  // Disabled users have sessions revoked and cannot validate sessions or handoff codes.
  const s2 = await store.createSession({ userId: created.id, kind: "bearer", ttlMs });
  const code2 = await store.createHandoffCode({ userId: created.id, ttlMs: 60_000 });
  assert.equal(await store.setUserDisabled(created.id, true), true);
  assert.equal(await store.validateSession(s2.token, { kind: "bearer" }), null);
  assert.equal(await store.consumeHandoffCode(code2), null);

  // Expired sessions and handoff codes are pruned.
  const shortSession = await store.createSession({
    userId: other.id,
    kind: "bearer",
    ttlMs: 1_000,
  });
  await store.createHandoffCode({ userId: other.id, ttlMs: 1_000 });
  nowMs += 5_000;
  await store.pruneExpired();
  assert.equal(await store.validateSession(shortSession.token, { kind: "bearer" }), null);
  const usersList = await store.listUsers();
  assert.equal(usersList.length, 2);
});

test("withStartupLock uses a dedicated client without query_timeout, locks, and always closes it", async () => {
  const queries: string[] = [];
  let connected = false;
  let ended = false;
  let errorListenerAttached = false;
  let receivedConfig: Record<string, unknown> | undefined;

  await assert.rejects(
    () =>
      withStartupLock(
        "postgres://example/hub",
        async () => {
          throw new Error("migration failed");
        },
        (config) => {
          receivedConfig = config as Record<string, unknown>;
          return {
            on(event: string) {
              if (event === "error") errorListenerAttached = true;
              return this as never;
            },
            async connect() {
              connected = true;
            },
            async query(text: string) {
              queries.push(text);
              return { rows: [] } as never;
            },
            async end() {
              ended = true;
            },
          } as unknown as Parameters<typeof withStartupLock>[2] extends
            | ((config: never) => infer R)
            | undefined
            ? R
            : never;
        },
      ),
    /migration failed/,
  );
  assert.equal(connected, true);
  assert.equal(ended, true);
  assert.equal(errorListenerAttached, true);
  assert.equal(receivedConfig?.query_timeout, undefined);
  assert.equal(receivedConfig?.statement_timeout, undefined);
  assert.deepEqual(queries, ["SELECT pg_advisory_lock($1)", "SELECT pg_advisory_unlock($1)"]);
});

test("validateSession enforces absolute TTL cap and reports refreshedTtlMs on slide", async (t) => {
  const { db } = await openTestDb(t);
  let nowMs = Date.parse("2026-01-01T00:00:00Z");
  const store = new PostgresAuthStore(db, () => nowMs);
  const user = await store.upsertUserFromOidc({ sub: "u-ttl", name: "Cap", role: "member" });
  const dayMs = 24 * 60 * 60_000;
  const slidingTtlMs = 10 * dayMs;
  const maxAbsoluteTtlMs = 15 * dayMs;

  const session = await store.createSession({
    userId: user.id,
    kind: "cookie",
    ttlMs: slidingTtlMs,
  });

  // Slide at day 8: capped at day 15 (7 days remaining), not day 18.
  nowMs += 8 * dayMs;
  const slid = await store.validateSession(session.token, {
    kind: "cookie",
    slidingTtlMs,
    maxAbsoluteTtlMs,
  });
  assert.ok(slid);
  assert.equal(slid.expiresAt.getTime(), Date.parse("2026-01-01T00:00:00Z") + maxAbsoluteTtlMs);
  assert.equal(slid.refreshedTtlMs, 7 * dayMs);

  // At day 15 (absolute cap reached), session is rejected and removed from active sessions.
  nowMs = Date.parse("2026-01-01T00:00:00Z") + maxAbsoluteTtlMs;
  assert.equal(
    await store.validateSession(session.token, {
      kind: "cookie",
      slidingTtlMs,
      maxAbsoluteTtlMs,
    }),
    null,
  );
  assert.deepEqual(await store.listUserSessions(user.id), []);
});

test("syncUserGroupsByOidcSub disables Pocket ID disabled and deleted users when complete", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { db } = await openTestDb(t);
  const store = new PostgresAuthStore(db);
  const kept = await store.upsertUserFromOidc({ sub: "sub-kept", name: "Kept", role: "member" });
  const disabledInIdp = await store.upsertUserFromOidc({
    sub: "sub-dis",
    name: "Disabled",
    role: "admin",
  });
  const deletedInIdp = await store.upsertUserFromOidc({
    sub: "sub-del",
    name: "Deleted",
    role: "admin",
  });

  const keptSess = await store.createSession({ userId: kept.id, kind: "bearer", ttlMs: 60_000 });
  const disSess = await store.createSession({
    userId: disabledInIdp.id,
    kind: "bearer",
    ttlMs: 60_000,
  });
  const delSess = await store.createSession({
    userId: deletedInIdp.id,
    kind: "bearer",
    ttlMs: 60_000,
  });

  // Incomplete sync disables explicitly disabled users, but keeps missing users.
  const partialMemberships = new Map([
    ["sub-kept", { groups: ["family"], role: "member" as const }],
    ["sub-dis", { groups: ["admin"], role: "admin" as const, disabled: true }],
  ]);
  await store.syncUserGroupsByOidcSub(partialMemberships, { disableMissing: false });
  assert.ok(await store.validateSession(keptSess.token, { kind: "bearer" }));
  assert.equal(await store.validateSession(disSess.token, { kind: "bearer" }), null);
  assert.ok(await store.validateSession(delSess.token, { kind: "bearer" }));

  // A user who signs in concurrently after the Pocket ID fetch started must not be disabled.
  const fetchedBeforeNewUser = new Date(Date.now() - 10_000);
  const brandNew = await store.upsertUserFromOidc({
    sub: "sub-new",
    name: "Brand New",
    role: "member",
  });
  const newSess = await store.createSession({ userId: brandNew.id, kind: "bearer", ttlMs: 60_000 });

  // Complete sync disables users created before the fetch (simulated via future cutoff for deletedInIdp).
  await store.syncUserGroupsByOidcSub(partialMemberships, {
    disableMissing: true,
    missingCreatedBefore: fetchedBeforeNewUser,
  });
  assert.ok(await store.validateSession(newSess.token, { kind: "bearer" }));
  assert.ok(await store.validateSession(delSess.token, { kind: "bearer" }));

  // Once cutoff is after deletedInIdp's creation, deletedInIdp is disabled and revoked.
  await store.syncUserGroupsByOidcSub(partialMemberships, {
    disableMissing: true,
    missingCreatedBefore: new Date(Date.now() + 60_000),
  });
  assert.ok(await store.validateSession(keptSess.token, { kind: "bearer" }));
  assert.equal(await store.validateSession(delSess.token, { kind: "bearer" }), null);
});

test("syncUserGroupsByOidcSub revokes sessions, handoff codes, and cascaded push tokens when a non-admin loses all groups", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { db } = await openTestDb(t);
  const store = new PostgresAuthStore(db);

  const memberRemoved = await store.upsertUserFromOidc({
    sub: "sub-removed-from-family",
    name: "Removed Member",
    role: "member",
    groups: ["family"],
  });
  const memberPartial = await store.upsertUserFromOidc({
    sub: "sub-partial-loss",
    name: "Partial Member",
    role: "member",
    groups: ["family", "guests"],
  });
  const adminNoGroups = await store.upsertUserFromOidc({
    sub: "sub-admin",
    name: "Admin User",
    role: "admin",
    groups: ["admins"],
  });
  const demotedAdmin = await store.upsertUserFromOidc({
    sub: "sub-demoted",
    name: "Demoted Admin",
    role: "admin",
    groups: ["admins"],
  });

  const removedCookie = await store.createSession({
    userId: memberRemoved.id,
    kind: "cookie",
    ttlMs: 60_000,
  });
  const removedBearer = await store.createSession({
    userId: memberRemoved.id,
    kind: "bearer",
    ttlMs: 60_000,
  });
  const removedHandoff = await store.createHandoffCode({
    userId: memberRemoved.id,
    ttlMs: 60_000,
  });
  await db.insert(devicePushTokens).values({
    token: "ExpoPushToken[removed-user-device]",
    userId: memberRemoved.id,
    sessionId: removedBearer.sessionId,
    platform: "ios",
  });

  const partialSess = await store.createSession({
    userId: memberPartial.id,
    kind: "bearer",
    ttlMs: 60_000,
  });
  const adminSess = await store.createSession({
    userId: adminNoGroups.id,
    kind: "bearer",
    ttlMs: 60_000,
  });
  const demotedSess = await store.createSession({
    userId: demotedAdmin.id,
    kind: "bearer",
    ttlMs: 60_000,
  });

  const updated = await store.syncUserGroupsByOidcSub(
    new Map([
      ["sub-removed-from-family", { groups: [], role: "member" }],
      ["sub-partial-loss", { groups: ["guests"], role: "member" }],
      ["sub-admin", { groups: [], role: "admin" }],
      ["sub-demoted", { groups: [], role: "member" }],
    ]),
  );
  assert.equal(updated, 4);

  // Member who lost all groups has all sessions, handoff codes, and cascaded push tokens revoked.
  assert.equal(await store.validateSession(removedCookie.token, { kind: "cookie" }), null);
  assert.equal(await store.validateSession(removedBearer.token, { kind: "bearer" }), null);
  assert.equal(await store.consumeHandoffCode(removedHandoff), null);
  assert.deepEqual(
    await db.select().from(devicePushTokens).where(eq(devicePushTokens.userId, memberRemoved.id)),
    [],
  );

  // Demoted admin who now has empty groups also has sessions revoked.
  assert.equal(await store.validateSession(demotedSess.token, { kind: "bearer" }), null);

  // Member who still belongs to another group keeps their session with updated groups.
  const partialValidated = await store.validateSession(partialSess.token, { kind: "bearer" });
  assert.ok(partialValidated);
  assert.deepEqual(partialValidated.user.groups, ["guests"]);

  // Admin stays signed in even with empty non-admin group list.
  assert.ok(await store.validateSession(adminSess.token, { kind: "bearer" }));
});

test("Pocket ID payload missing both userGroups and groups preserves roles, groups, and sessions", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { db } = await openTestDb(t);
  const store = new PostgresAuthStore(db);

  const admin = await store.upsertUserFromOidc({
    sub: "sub-admin-missing",
    name: "Admin",
    role: "admin",
    groups: ["admin"],
  });
  const member = await store.upsertUserFromOidc({
    sub: "sub-member-missing",
    name: "Family",
    role: "member",
    groups: ["family"],
  });
  const removed = await store.upsertUserFromOidc({
    sub: "sub-member-empty",
    name: "Removed",
    role: "member",
    groups: ["family"],
  });

  const adminSess = await store.createSession({ userId: admin.id, kind: "bearer", ttlMs: 60_000 });
  const memberSess = await store.createSession({
    userId: member.id,
    kind: "bearer",
    ttlMs: 60_000,
  });
  const removedSess = await store.createSession({
    userId: removed.id,
    kind: "bearer",
    ttlMs: 60_000,
  });

  const synced = await syncPocketId(
    { issuer: "https://auth.example.com", apiKey: "pk-key", adminGroup: "admin" },
    async (input) => {
      const url = String(input);
      if (url.includes("user-groups")) {
        return Response.json({ data: [], pagination: { totalPages: 1 } });
      }
      return Response.json({
        data: [
          { id: "sub-admin-missing" },
          { id: "sub-member-missing" },
          { id: "sub-member-empty", userGroups: [] },
        ],
        pagination: { totalPages: 1 },
      });
    },
  );

  const updated = await store.syncUserGroupsByOidcSub(synced.userMemberships, {
    disableMissing: synced.complete,
    missingCreatedBefore: new Date(Date.now() + 60_000),
  });
  assert.equal(updated, 1);

  const validAdmin = await store.validateSession(adminSess.token, { kind: "bearer" });
  assert.ok(validAdmin);
  assert.equal(validAdmin.user.role, "admin");
  assert.deepEqual(validAdmin.user.groups, ["admin"]);

  const validMember = await store.validateSession(memberSess.token, { kind: "bearer" });
  assert.ok(validMember);
  assert.equal(validMember.user.role, "member");
  assert.deepEqual(validMember.user.groups, ["family"]);

  // Explicit empty array still revokes sessions for the non-admin user.
  assert.equal(await store.validateSession(removedSess.token, { kind: "bearer" }), null);
});

test("getActiveUser returns users who are neither disabled nor deleted", async (t) => {
  const { db } = await openTestDb(t);
  const store = new PostgresAuthStore(db);
  const { id } = await store.upsertUserFromOidc({
    sub: "active",
    email: "active@example.com",
    name: "Active",
    role: "member",
    groups: ["family"],
  });

  assert.deepEqual(await store.getActiveUser(id), {
    id,
    email: "active@example.com",
    name: "Active",
    role: "member",
    groups: ["family"],
  });
  await store.setUserDisabled(id, true);
  assert.equal(await store.getActiveUser(id), null);
  await store.setUserDisabled(id, false);
  assert.equal((await store.getActiveUser(id))?.id, id);
  await db.delete(users).where(eq(users.id, id));
  assert.equal(await store.getActiveUser(id), null);
  assert.equal(await store.getActiveUser(crypto.randomUUID()), null);
  assert.equal(await store.getActiveUser("not-a-uuid"), null);
});
