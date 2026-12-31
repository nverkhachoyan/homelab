import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { collectHubAlerts, createApp } from "./app.js";
import { parseConfig } from "./config.js";
import { PostgresAuthStore } from "./db/auth-store.js";
import { openTestDb } from "./db/test-db.js";
import { EventBus } from "./events.js";
import { Notifier } from "./notifier.js";
import { PermissionManager } from "./permissions.js";
import { PluginHost } from "./plugin-host.js";
import { DEFAULT_PLUGIN_SETTINGS, PluginSettingsManager } from "./plugin-settings.js";
import { createMemoryStore } from "./store.js";
import type { AdminOverviewResponse, HubStatus, PluginSettings } from "./types.js";

test("PluginSettingsManager persists updates and notifies on change", () => {
  const store = createMemoryStore<Record<string, Partial<PluginSettings>>>();
  let changes = 0;
  const manager = new PluginSettingsManager(store, () => {
    changes += 1;
  });

  assert.deepEqual(manager.get("frigate"), DEFAULT_PLUGIN_SETTINGS);
  const updated = manager.update("frigate", { showOnOverview: false, muteVoice: true });
  assert.equal(updated.showOnOverview, false);
  assert.equal(updated.muteVoice, true);
  assert.equal(updated.showCards, true);
  assert.equal(changes, 1);

  const reloaded = new PluginSettingsManager(store);
  assert.equal(reloaded.get("frigate").showOnOverview, false);
  assert.equal(reloaded.get("frigate").muteVoice, true);
});

test("admin routes update plugin settings, per-plugin access, roles, and user overrides", async (t) => {
  const config = parseConfig(`
title: Test Hub
apiToken: admin-secret
links:
  - { label: Jellyfin, url: https://tv.example.com }
plugins:
  frigate: {}
  matter: {}
`).hub;

  const host = new PluginHost(
    {
      events: new EventBus(),
      mqtt: null,
      store: () => createMemoryStore(),
      notify: async () => ({ status: "sent" }),
    },
    async (id) => ({
      settings: z.object({}),
      setup: () => ({
        alerts: () => (id === "frigate" ? ["Camera offline"] : []),
        announces: id === "frigate",
        phoneAlerts:
          id === "frigate" ? [{ id: "doorbell", title: "Doorbell", detail: "Someone rings" }] : [],
      }),
    }),
  );
  await host.loadAll({ frigate: {}, matter: {} });

  const { db } = await openTestDb(t);
  const authStore = new PostgresAuthStore(db);
  const member = await authStore.upsertUserFromOidc({
    sub: "sub-1",
    name: "Alex",
    role: "member",
    groups: ["guests"],
  });

  const permissions = new PermissionManager(
    ["frigate", "matter"],
    config.links,
    undefined,
    undefined,
    "admin",
  );
  const pluginSettings = new PluginSettingsManager();
  let syncCalls = 0;

  const app = createApp({
    config,
    host,
    notifier: new Notifier(),
    authStore,
    permissions,
    pluginSettings,
    syncPocketIdGroups: async () => {
      syncCalls += 1;
      permissions.syncOidcGroups([{ name: "kids", friendlyName: "Kids" }]);
    },
    isMqttConnected: () => true,
    webDir: "/nonexistent",
  });

  const headers = {
    authorization: "Bearer admin-secret",
    "content-type": "application/json",
  };

  // GET /api/admin/overview must not mutate permissions by auto-creating roles.
  const overviewRes = await app.request("/api/admin/overview", { headers });
  assert.equal(overviewRes.status, 200);
  const overview = (await overviewRes.json()) as AdminOverviewResponse;
  assert.equal(overview.pocketIdSyncEnabled, true);
  assert.deepEqual(
    overview.roles.map((r) => r.id),
    ["default"],
  );
  const frigate = overview.pluginDetails.find((p) => p.id === "frigate");
  assert.equal(frigate?.announces, true);
  assert.equal(frigate?.activeAlerts, 1);
  assert.equal(frigate?.phoneAlerts[0]?.id, "frigate/doorbell");

  // Register "guests" role explicitly (as sign-in or Pocket ID sync does).
  permissions.syncOidcGroups([{ name: "guests" }]);

  // Mute alerts + hide from Overview.
  const patchSettings = await app.request("/api/admin/plugins/frigate/settings", {
    method: "PATCH",
    headers,
    body: JSON.stringify({ muteAlerts: true, showOnOverview: false, muteActivity: true }),
  });
  assert.equal(patchSettings.status, 200);

  // Muted alerts become quiet and disappear from /api/status alerts, and showOnOverview is false.
  const alerts = collectHubAlerts(host, undefined, pluginSettings);
  assert.equal(alerts[0]?.quiet, true);

  const status = (await (await app.request("/api/status", { headers })).json()) as HubStatus;
  assert.equal(status.alerts.length, 0);
  const statusFrigate = status.plugins.find((p) => p.id === "frigate");
  assert.equal(statusFrigate?.showOnOverview, false);
  assert.equal(statusFrigate?.showCards, undefined);

  // Update per-plugin access for role + user override.
  const accessRes = await app.request("/api/admin/plugins/matter/access", {
    method: "PATCH",
    headers,
    body: JSON.stringify({
      roles: { guests: "read" },
      users: { [member.id]: "control" },
    }),
  });
  assert.equal(accessRes.status, 200);
  assert.equal(
    permissions.pluginAccess(
      {
        user: { id: member.id, name: "Alex", role: "member", groups: ["guests"] },
        scopes: ["read", "control"],
      },
      "matter",
    ),
    "control",
  );

  // Sync groups from Pocket ID.
  const syncRes = await app.request("/api/admin/sync-groups", { method: "POST", headers });
  assert.equal(syncRes.status, 200);
  assert.equal(syncCalls, 1);
  const synced = (await syncRes.json()) as AdminOverviewResponse;
  assert.ok(synced.roles.some((r) => r.id === "kids" && r.name === "Kids"));

  // Deleting a role still assigned to an active user is refused with 409; unused role deletes cleanly.
  assert.equal(
    (await app.request("/api/admin/roles/guests", { method: "DELETE", headers })).status,
    409,
  );
  assert.equal(
    (await app.request("/api/admin/roles/kids", { method: "DELETE", headers })).status,
    200,
  );
});
