import assert from "node:assert/strict";
import { test } from "node:test";
import type { AccessRole } from "../../server/types.js";
import {
  groupPlugins,
  presetPermissions,
  resolveInheritedPluginLevel,
  summarizePluginRow,
  summarizeRole,
} from "../lib/admin.ts";
import { initialsFor } from "../lib/format.ts";
import type { SectionId } from "../sections";

const links = [
  { label: "Radarr", url: "https://radarr.test" },
  { label: "Jellyfin", url: "https://jellyfin.test" },
];
const plugins = ["matter", "frigate", "kubernetes"];

test("presets set plugin levels, the system page and infra links", () => {
  const none = presetPermissions("none", plugins, links);
  assert.deepEqual(none.plugins, { matter: "none", frigate: "none", kubernetes: "none" });
  assert.equal(none.showActivity, false);
  assert.deepEqual(none.hiddenLinks, ["https://radarr.test", "https://jellyfin.test"]);

  const home = presetPermissions("home", plugins, links);
  assert.deepEqual(home.plugins, { matter: "control", frigate: "read", kubernetes: "none" });
  assert.equal(home.showSystemSection, false);
  assert.deepEqual(home.hiddenLinks, ["https://radarr.test"]);

  const viewAll = presetPermissions("view-all", plugins, links);
  assert.deepEqual(viewAll.plugins, { matter: "control", frigate: "read", kubernetes: "read" });
  assert.deepEqual(viewAll.hiddenLinks, []);

  const full = presetPermissions("full", plugins, links);
  assert.deepEqual(new Set(Object.values(full.plugins)), new Set(["control"]));
});

test("plugins are grouped by section in page order", () => {
  const sections: Record<string, SectionId> = {
    matter: "devices",
    alexa: "devices",
    media: "media",
  };
  const findSection = (id: string) => sections[id] ?? "system";
  assert.deepEqual(groupPlugins(["kubernetes", "media", "matter", "alexa"], findSection), [
    { section: "devices", ids: ["matter", "alexa"] },
    { section: "media", ids: ["media"] },
    { section: "system", ids: ["kubernetes"] },
  ]);
});

test("resolves inherited plugin level across Pocket ID groups and summarizes rows", () => {
  const roles: AccessRole[] = [
    {
      id: "default",
      name: "Default",
      source: "builtin",
      permissions: presetPermissions("home", plugins, links),
    },
    {
      id: "guests",
      name: "Guests",
      source: "oidc",
      permissions: presetPermissions("none", plugins, links),
    },
    {
      id: "cameras",
      name: "Cameras",
      source: "oidc",
      permissions: {
        ...presetPermissions("none", plugins, links),
        plugins: { matter: "none", frigate: "read", kubernetes: "none" },
      },
    },
  ];

  assert.equal(resolveInheritedPluginLevel([], roles, "matter"), "control");
  assert.equal(resolveInheritedPluginLevel(["guests"], roles, "matter"), "none");
  assert.equal(resolveInheritedPluginLevel(["guests", "cameras"], roles, "frigate"), "read");
  assert.equal(summarizeRole(roles[0]), "1 control · 1 view");

  const summary = summarizePluginRow(
    {
      id: "frigate",
      activeAlerts: 0,
      hasAlerts: false,
      announces: true,
      phoneAlerts: [],
      settings: {
        showOnOverview: false,
        showCards: true,
        muteAlerts: false,
        muteVoice: true,
        muteActivity: false,
      },
    },
    roles,
    { u1: { plugins: { frigate: "control" } } },
  );
  assert.equal(summary, "Default: View · 1 override · off Overview, voice muted");
});

test("initials come from the first and last name", () => {
  assert.equal(initialsFor("Ada King Lovelace"), "AL");
  assert.equal(initialsFor("ada"), "AD");
  assert.equal(initialsFor("  "), "");
});
