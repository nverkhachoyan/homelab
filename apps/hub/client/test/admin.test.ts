import assert from "node:assert/strict";
import { test } from "node:test";
import { groupPlugins, presetPermissions } from "../lib/admin.ts";
import { initialsFor } from "../lib/format.ts";
import type { SectionId } from "../sections";

const links = [
  { label: "Radarr", url: "https://radarr.test" },
  { label: "Jellyfin", url: "https://jellyfin.test" },
];
const plugins = ["matter", "frigate", "kubernetes"];

test("presets set plugin levels, the system page and infra links", () => {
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

test("initials come from the first and last name", () => {
  assert.equal(initialsFor("Ada King Lovelace"), "AL");
  assert.equal(initialsFor("ada"), "AD");
  assert.equal(initialsFor("  "), "");
});
