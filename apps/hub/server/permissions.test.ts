import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDefaultPermissions, PermissionManager } from "./permissions.js";

const links = [
  { label: "Jellyfin", url: "https://tv.example.com" },
  { label: "Requests", url: "https://requests.example.com" },
  { label: "Radarr", url: "https://radarr.example.com" },
  { label: "Sonarr", url: "https://sonarr.example.com" },
];

const plugins = [
  "homekit-thermostat",
  "matter",
  "frigate",
  "proxmox-ve",
  "kubernetes",
  "notion-tasks",
  "gate-lock",
];

test("builds empty least-privilege defaults for the built-in Default role", () => {
  const defaults = buildDefaultPermissions(plugins, links);
  for (const id of plugins) {
    assert.equal(defaults.plugins[id], "none", id);
  }
  assert.equal(defaults.showSystemSection, false);
  assert.equal(defaults.showActivity, false);
  assert.equal(defaults.allowSpeech, false);
  assert.deepEqual(
    defaults.hiddenLinks,
    links.map((l) => l.url),
  );
});

test("enforces member permissions while keeping admin unrestricted", () => {
  let changes = 0;
  const manager = new PermissionManager(plugins, links, () => {
    changes += 1;
  });

  const admin = {
    user: { id: "u-admin", name: "Admin", role: "admin" as const },
    scopes: ["admin"] as const,
  };
  const member = {
    user: { id: "u-fam", name: "Family", role: "member" as const },
    scopes: ["read", "control", "notify"] as const,
  };

  assert.equal(manager.canAccessPlugin(admin, "proxmox-ve", "control"), true);
  assert.equal(manager.canViewSystem(admin), true);
  assert.equal(manager.filterLinks(admin).length, 4);

  // Built-in Default role starts empty so ungrouped members have no access until granted.
  assert.equal(manager.canAccessPlugin(member, "matter", "read"), false);
  assert.equal(manager.canAccessPlugin(member, "frigate", "read"), false);
  assert.equal(manager.canAccessPlugin(member, "proxmox-ve", "read"), false);
  assert.equal(manager.canViewSystem(member), false);
  assert.equal(manager.canViewActivity(member), false);
  assert.equal(manager.canSpeak(member), false);
  assert.deepEqual(manager.filterLinks(member), []);

  const current = manager.getMemberPermissions();
  manager.updateMemberPermissions({
    ...current,
    plugins: { ...current.plugins, matter: "control", frigate: "read", "proxmox-ve": "read" },
    showSystemSection: true,
    showActivity: true,
    allowSpeech: true,
    hiddenLinks: ["https://radarr.example.com", "https://sonarr.example.com"],
  });

  assert.equal(changes, 1);
  assert.equal(manager.canAccessPlugin(member, "matter", "control"), true);
  assert.equal(manager.canAccessPlugin(member, "frigate", "read"), true);
  assert.equal(manager.canAccessPlugin(member, "frigate", "control"), false);
  assert.equal(manager.canAccessPlugin(member, "proxmox-ve", "read"), true);
  assert.equal(manager.canAccessPlugin(member, "proxmox-ve", "control"), false);
  assert.equal(manager.canViewSystem(member), true);
  assert.equal(manager.canViewActivity(member), true);
  assert.equal(manager.canSpeak(member), true);
  assert.deepEqual(
    manager.filterLinks(member).map((l) => l.label),
    ["Jellyfin", "Requests"],
  );
});

test("restricts non-admin API tokens from gate-lock and frigate while preserving admin and member rules", () => {
  const manager = new PermissionManager(plugins, links);
  const readToken = { scopes: ["notify", "mcp", "read"] as const };
  const controlToken = { scopes: ["mcp", "read", "control"] as const };
  const adminToken = { scopes: ["admin"] as const };

  assert.equal(manager.pluginAccess(readToken, "matter"), "read");
  assert.equal(manager.pluginAccess(readToken, "gate-lock"), "none");
  assert.equal(manager.pluginAccess(readToken, "frigate"), "none");

  assert.equal(manager.pluginAccess(controlToken, "matter"), "control");
  assert.equal(manager.pluginAccess(controlToken, "gate-lock"), "none");
  assert.equal(manager.pluginAccess(controlToken, "frigate"), "none");

  assert.equal(manager.pluginAccess(adminToken, "gate-lock"), "control");
  assert.equal(manager.pluginAccess(adminToken, "frigate"), "control");
});

test("resolves Pocket ID group roles additively and applies per-user overrides on top", () => {
  const manager = new PermissionManager(plugins, links, undefined, "admin");

  manager.syncOidcGroups([
    { name: "admin", friendlyName: "Admins" },
    { name: "family", friendlyName: "Family" },
    { name: "guests", friendlyName: "Guests" },
    { name: "gate", friendlyName: "Gate Access" },
  ]);

  const roleIds = manager.getRoles().map((r) => r.id);
  assert.deepEqual(roleIds, ["default", "family", "gate", "guests"]);

  // Freshly synced groups (including family when Default is empty) start least-privilege.
  const familyMember = {
    user: { id: "u-family", name: "Family", role: "member" as const, groups: ["family"] },
    scopes: ["read", "control", "notify"] as const,
  };
  assert.equal(manager.pluginAccess(familyMember, "matter"), "none");
  assert.equal(manager.pluginAccess(familyMember, "frigate"), "none");
  assert.equal(manager.canViewActivity(familyMember), false);

  const guest = {
    user: { id: "u-guest", name: "Guest", role: "member" as const, groups: ["guests"] },
    scopes: ["read", "control", "notify"] as const,
  };
  assert.equal(manager.pluginAccess(guest, "matter"), "none");
  assert.equal(manager.canViewActivity(guest), false);

  // Configure "guests" and "gate" via per-plugin access helper.
  manager.setPluginAccess("frigate", { roles: { guests: "read" } });
  manager.setPluginAccess("gate-lock", { roles: { gate: "control" } });

  const guestWithGate = {
    user: { id: "u-both", name: "Both", role: "member" as const, groups: ["guests", "gate"] },
    scopes: ["read", "control", "notify"] as const,
  };
  assert.equal(manager.pluginAccess(guestWithGate, "frigate"), "read");
  assert.equal(manager.pluginAccess(guestWithGate, "gate-lock"), "control");
  assert.equal(manager.pluginAccess(guestWithGate, "matter"), "none");

  // Per-user override can both grant and restrict regardless of group.
  manager.setPluginAccess("gate-lock", { users: { "u-both": "none" } });
  manager.setPluginAccess("matter", { users: { "u-both": "control" } });
  assert.equal(manager.pluginAccess(guestWithGate, "gate-lock"), "none");
  assert.equal(manager.pluginAccess(guestWithGate, "matter"), "control");

  // Clearing an override falls back to the resolved group role.
  manager.setPluginAccess("gate-lock", { users: { "u-both": null } });
  assert.equal(manager.pluginAccess(guestWithGate, "gate-lock"), "control");

  assert.equal(manager.deleteRole("default"), false);
  assert.equal(manager.deleteRole("guests"), true);
});
