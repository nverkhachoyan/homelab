import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDefaultPermissions, PermissionManager } from "./permissions.js";
import { createMemoryStore } from "./store.js";
import type { MemberPermissions } from "./types.js";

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

test("builds home-first defaults for family members", () => {
  const defaults = buildDefaultPermissions(plugins, links);
  assert.equal(defaults.plugins["homekit-thermostat"], "control");
  assert.equal(defaults.plugins.matter, "control");
  assert.equal(defaults.plugins.frigate, "read");
  assert.equal(defaults.plugins["proxmox-ve"], "none");
  assert.equal(defaults.plugins.kubernetes, "none");
  assert.equal(defaults.plugins["notion-tasks"], "none");
  // It opens the gate, so an admin has to grant it.
  assert.equal(defaults.plugins["gate-lock"], "none");
  assert.equal(defaults.showSystemSection, false);
  assert.equal(defaults.showActivity, true);
  assert.equal(defaults.allowSpeech, true);
  assert.deepEqual(defaults.hiddenLinks, [
    "https://radarr.example.com",
    "https://sonarr.example.com",
  ]);
});

test("enforces member permissions while keeping admin unrestricted and persisting updates", () => {
  const store = createMemoryStore<MemberPermissions>();
  let changes = 0;
  const manager = new PermissionManager(plugins, links, store, () => {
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

  assert.equal(manager.canAccessPlugin(member, "matter", "control"), true);
  assert.equal(manager.canAccessPlugin(member, "frigate", "read"), true);
  assert.equal(manager.canAccessPlugin(member, "frigate", "control"), false);
  assert.equal(manager.canAccessPlugin(member, "proxmox-ve", "read"), false);
  assert.equal(manager.canViewSystem(member), false);
  assert.deepEqual(
    manager.filterLinks(member).map((l) => l.label),
    ["Jellyfin", "Requests"],
  );

  const current = manager.getMemberPermissions();
  manager.updateMemberPermissions({
    ...current,
    plugins: { ...current.plugins, "proxmox-ve": "read" },
    showSystemSection: true,
    allowSpeech: false,
  });

  assert.equal(changes, 1);
  assert.equal(manager.canAccessPlugin(member, "proxmox-ve", "read"), true);
  assert.equal(manager.canAccessPlugin(member, "proxmox-ve", "control"), false);
  assert.equal(manager.canViewSystem(member), true);
  assert.equal(manager.canSpeak(member), false);

  // Reloading from store preserves the admin's saved overrides.
  const reloaded = new PermissionManager(plugins, links, store);
  assert.equal(reloaded.canAccessPlugin(member, "proxmox-ve", "read"), true);
  assert.equal(reloaded.canSpeak(member), false);
});
