import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { AlertDismissals, alertId } from "../alert-dismissals.js";
import { PermissionManager } from "../permissions.js";
import { PhoneAlerts } from "../phone-alerts.js";
import { PluginSettingsManager } from "../plugin-settings.js";
import { PostgresAuthStore } from "./auth-store.js";
import { migrateKvHubState } from "./migrate-kv-state.js";
import { LEGACY_MIGRATIONS, runMigrations } from "./migrations.js";
import {
  accessRoles,
  kvStore,
  pluginSettings,
  userAlertDismissals,
  userAlertPreferences,
  userPermissionOverrides,
  users,
} from "./schema.js";
import { openTestDb } from "./test-db.js";

test("core hub state managers persist to normalized Drizzle tables and cascade on user deletion", async (t) => {
  const { db } = await openTestDb(t);
  const auth = new PostgresAuthStore(db);
  const alice = await auth.upsertUserFromOidc({
    sub: "alice",
    name: "Alice",
    role: "member",
    groups: ["guests"],
  });
  const bob = await auth.upsertUserFromOidc({
    sub: "bob",
    name: "Bob",
    role: "member",
  });

  // 1. PluginSettingsManager
  const settingsMgr = new PluginSettingsManager(undefined, undefined, db);
  await settingsMgr.load();
  settingsMgr.update("frigate", { showOnOverview: false, muteVoice: true });
  await settingsMgr.flush();

  const reloadedSettings = new PluginSettingsManager(undefined, undefined, db);
  await reloadedSettings.load();
  assert.equal(reloadedSettings.get("frigate").showOnOverview, false);
  assert.equal(reloadedSettings.get("frigate").muteVoice, true);
  assert.equal((await db.select().from(pluginSettings)).length, 1);

  // 2. PermissionManager (roles + user overrides)
  const links = [{ label: "Jellyfin", url: "https://tv.example.com" }];
  const perms = new PermissionManager(
    ["frigate", "matter"],
    links,
    undefined,
    undefined,
    "admin",
    db,
  );
  await perms.load();
  perms.syncOidcGroups([{ name: "guests", friendlyName: "Guests" }]);
  perms.setPluginAccess("matter", {
    roles: { guests: "read" },
    users: { [alice.id]: "control" },
  });
  perms.setUserOverrides(bob.id, { showActivity: false });
  await perms.flush();

  const reloadedPerms = new PermissionManager(
    ["frigate", "matter"],
    links,
    undefined,
    undefined,
    "admin",
    db,
  );
  await reloadedPerms.load();
  assert.equal(
    reloadedPerms.pluginAccess({ user: alice, scopes: ["read", "control"] }, "matter"),
    "control",
  );
  assert.equal(reloadedPerms.getUserOverrides()[bob.id]?.showActivity, false);
  assert.ok((await db.select().from(accessRoles)).some((r) => r.id === "guests"));

  // 3. PhoneAlerts
  const phoneAlerts = new PhoneAlerts(undefined, db);
  await phoneAlerts.load();
  phoneAlerts.update(alice.id, { "frigate/doorbell": false, "frigate/people": true });
  phoneAlerts.update(bob.id, { "frigate/doorbell": false });
  await phoneAlerts.flush();

  const reloadedPhoneAlerts = new PhoneAlerts(undefined, db);
  await reloadedPhoneAlerts.load();
  assert.equal(reloadedPhoneAlerts.isWanted(alice.id, "frigate/doorbell"), false);
  assert.equal(reloadedPhoneAlerts.isWanted(alice.id, "frigate/people"), true);
  assert.equal(reloadedPhoneAlerts.isWanted(bob.id, "frigate/doorbell"), false);

  // 4. AlertDismissals + forgetResolved
  let now = 0;
  const dismissals = new AlertDismissals(undefined, { now: () => now, db });
  await dismissals.load();
  const keptAlert = { plugin: "matter", message: "Bedroom is unreachable." };
  const resolvedAlert = { plugin: "nut-ups", message: "Battery low." };
  dismissals.dismiss(alice.id, alertId(keptAlert));
  dismissals.dismiss(alice.id, alertId(resolvedAlert));
  dismissals.dismiss(bob.id, alertId(keptAlert));
  await dismissals.flush();

  now = 20 * 60_000;
  dismissals.forgetResolved([keptAlert]);
  await dismissals.flush();

  const reloadedDismissals = new AlertDismissals(undefined, { now: () => now, db });
  await reloadedDismissals.load();
  assert.equal(reloadedDismissals.isDismissed(alice.id, alertId(keptAlert)), true);
  assert.equal(reloadedDismissals.isDismissed(alice.id, alertId(resolvedAlert)), false);
  assert.equal(reloadedDismissals.isDismissed(bob.id, alertId(keptAlert)), true);

  // Verify kv_store was never written for core hub state.
  assert.equal((await db.select().from(kvStore)).length, 0);

  // 5. Deleting a user cascades across overrides, alert preferences, and dismissals.
  await db.delete(users).where(eq(users.id, alice.id));

  assert.equal(
    (
      await db
        .select()
        .from(userPermissionOverrides)
        .where(eq(userPermissionOverrides.userId, alice.id))
    ).length,
    0,
  );
  assert.equal(
    (await db.select().from(userAlertPreferences).where(eq(userAlertPreferences.userId, alice.id)))
      .length,
    0,
  );
  assert.equal(
    (await db.select().from(userAlertDismissals).where(eq(userAlertDismissals.userId, alice.id)))
      .length,
    0,
  );
  // Bob's rows remain intact.
  assert.equal(
    (
      await db
        .select()
        .from(userPermissionOverrides)
        .where(eq(userPermissionOverrides.userId, bob.id))
    ).length,
    1,
  );
  assert.equal(
    (await db.select().from(userAlertPreferences).where(eq(userAlertPreferences.userId, bob.id)))
      .length,
    1,
  );
  assert.equal(
    (await db.select().from(userAlertDismissals).where(eq(userAlertDismissals.userId, bob.id)))
      .length,
    1,
  );
});

test("migrateKvHubState upgrades legacy v1-v4 kv_store blobs idempotently and skips orphaned users", async (t) => {
  const { pg, db } = await openTestDb(t, { migrate: false });

  // Simulate an existing production database at legacy schema_migrations v1-v4.
  await pg.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
  for (const m of LEGACY_MIGRATIONS) {
    await pg.exec(m.sql);
    await pg.query("INSERT INTO schema_migrations (version, name) VALUES ($1, $2)", [
      m.version,
      m.name,
    ]);
  }

  const inserted = await pg.query<{ id: string }>(
    `INSERT INTO users (oidc_sub, email, name, role, oidc_groups)
     VALUES ('live-user', 'live@example.com', 'Live User', 'member', ARRAY['family'])
     RETURNING id`,
  );
  const liveUserId = inserted.rows[0].id;
  const orphanUuid = "00000000-0000-4000-8000-000000000099";

  // Populate legacy kv_store blobs + opaque plugin keys.
  const seedKv: Array<[string, unknown]> = [
    [
      "plugin-settings",
      {
        frigate: { showOnOverview: false, muteAlerts: true },
      },
    ],
    [
      "role-permissions",
      {
        version: 2,
        roles: [
          {
            id: "default",
            name: "Default",
            source: "builtin",
            permissions: {
              plugins: { frigate: "read", matter: "control" },
              showSystemSection: false,
              showActivity: true,
              allowSpeech: true,
              hiddenLinks: [],
            },
          },
          {
            id: "family",
            name: "Family",
            source: "oidc",
            permissions: {
              plugins: { frigate: "read", matter: "control" },
              showSystemSection: false,
              showActivity: true,
              allowSpeech: true,
              hiddenLinks: [],
            },
          },
        ],
        userOverrides: {
          [liveUserId]: { plugins: { frigate: "control" }, showSystemSection: true },
          [orphanUuid]: { showActivity: false },
          dev: { allowSpeech: false },
        },
      },
    ],
    [
      "phone-alerts",
      {
        [liveUserId]: { "frigate/doorbell": false, "frigate/people": true },
        [orphanUuid]: { "frigate/doorbell": false },
      },
    ],
    [
      "dismissed-alerts",
      {
        [liveUserId]: ["matter:Bedroom is unreachable."],
        [orphanUuid]: ["matter:Old alert."],
      },
    ],
    ["alexa-auth", { cookie: "preserve-me" }],
    ["active-alerts", ["frigate:Camera offline"]],
  ];
  for (const [key, value] of seedKv) {
    await pg.query("INSERT INTO kv_store (key, value) VALUES ($1, $2::jsonb)", [
      key,
      JSON.stringify(value),
    ]);
  }

  // Run Drizzle upgrade + kv state migration.
  const schemaResult = await runMigrations(db);
  assert.equal(schemaResult.baselined, true);
  assert.ok(schemaResult.appliedCount >= 1);

  const migrated = await migrateKvHubState(db);
  assert.deepEqual(migrated, {
    skipped: false,
    pluginSettings: 1,
    roles: 2,
    userOverrides: 1,
    alertPreferences: 2,
    alertDismissals: 1,
    skippedOrphanUsers: 2,
  });

  // Repeat call must be an idempotent no-op.
  const repeat = await migrateKvHubState(db);
  assert.equal(repeat.skipped, true);

  // Verify managers load all migrated state cleanly.
  const settingsMgr = new PluginSettingsManager(undefined, undefined, db);
  await settingsMgr.load();
  assert.equal(settingsMgr.get("frigate").showOnOverview, false);
  assert.equal(settingsMgr.get("frigate").muteAlerts, true);
  assert.equal(settingsMgr.get("frigate").showCards, true);

  const perms = new PermissionManager(["frigate", "matter"], [], undefined, undefined, "admin", db);
  await perms.load();
  assert.deepEqual(
    perms.getRoles().map((r) => r.id),
    ["default", "family"],
  );
  assert.equal(perms.getUserOverrides()[liveUserId]?.showSystemSection, true);
  assert.equal(perms.getUserOverrides()[orphanUuid], undefined);

  const phoneAlerts = new PhoneAlerts(undefined, db);
  await phoneAlerts.load();
  assert.equal(phoneAlerts.isWanted(liveUserId, "frigate/doorbell"), false);
  assert.equal(phoneAlerts.isWanted(liveUserId, "frigate/people"), true);

  const dismissals = new AlertDismissals(undefined, { db });
  await dismissals.load();
  assert.equal(dismissals.isDismissed(liveUserId, "matter:Bedroom is unreachable."), true);

  // Opaque plugin keys must remain untouched in kv_store, while migrated hub keys are gone.
  const remainingKeys = (await db.select({ key: kvStore.key }).from(kvStore))
    .map((r) => r.key)
    .sort();
  assert.deepEqual(remainingKeys, ["active-alerts", "alexa-auth"]);
});

test("migrateKvHubState preserves malformed kv_store blobs with a warning instead of deleting them", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const { db } = await openTestDb(t);

  await db.insert(kvStore).values([
    { key: "plugin-settings", value: { frigate: { muteAlerts: true } } },
    { key: "phone-alerts", value: "not-a-valid-map" },
  ]);

  const summary = await migrateKvHubState(db);
  assert.equal(summary.skipped, false);
  assert.equal(summary.pluginSettings, 1);
  assert.equal(summary.alertPreferences, 0);
  assert.equal(warn.mock.callCount(), 1);

  const remainingKeys = (await db.select({ key: kvStore.key }).from(kvStore)).map((r) => r.key);
  assert.deepEqual(remainingKeys, ["phone-alerts"]);
  assert.equal((await db.select().from(pluginSettings)).length, 1);
});
