import assert from "node:assert/strict";
import { test } from "node:test";
import type { HubStatus } from "../../server/types.js";
import { sectionHealth, visibleSections } from "../lib/shell.ts";
import type { Section, SectionId } from "../sections";

const IDS: SectionId[] = ["overview", "devices", "cameras", "solar", "media", "system", "settings"];
const sections = IDS.map((id) => ({ id, label: id })) as Section[];
const findSection = (plugin: string): SectionId => (plugin === "matter" ? "devices" : "system");

const status: HubStatus = {
  title: "Hub",
  uptimeSeconds: 1,
  quietHours: { range: "", active: false },
  mqttConnected: true,
  links: [],
  plugins: [{ id: "matter" }],
  alerts: [],
};
const capabilities = { admin: true, system: true, activity: true, speech: true, plugins: {} };

const visibleIds = (current: HubStatus | null) =>
  visibleSections(sections, current, findSection).map(({ id }) => id);

test("every section but settings shows until the hub has answered", () => {
  assert.deepEqual(visibleIds(null), [
    "overview",
    "devices",
    "cameras",
    "solar",
    "media",
    "system",
  ]);
});

test("sections without plugins or permission are hidden", () => {
  assert.deepEqual(visibleIds(status), ["overview", "devices", "system"]);
  assert.deepEqual(visibleIds({ ...status, capabilities }), [
    "overview",
    "devices",
    "system",
    "settings",
  ]);
  assert.deepEqual(
    visibleIds({
      ...status,
      user: { id: "u1", name: "Alex", role: "member" },
      capabilities: { ...capabilities, admin: false },
    }),
    ["overview", "devices", "system", "settings"],
  );
  assert.deepEqual(visibleIds({ ...status, capabilities: { ...capabilities, system: false } }), [
    "overview",
    "devices",
    "settings",
  ]);
  assert.deepEqual(
    visibleIds({
      ...status,
      plugins: [{ id: "matter", showCards: false }],
      capabilities,
    }),
    ["overview", "system", "settings"],
  );
});

test("an error outranks a warning in the same section", () => {
  const health = sectionHealth(
    {
      ...status,
      plugins: [
        { id: "a", error: "down" },
        { id: "b", pill: { text: "slow", tone: "warn" } },
      ],
      alerts: [{ plugin: "matter", message: "low battery" }],
    },
    findSection,
  );
  assert.deepEqual(
    [...health],
    [
      ["system", "err"],
      ["devices", "warn"],
    ],
  );
});

test("a lost MQTT connection marks the system section", () => {
  assert.deepEqual(
    [...sectionHealth({ ...status, mqttConnected: false }, findSection)],
    [["system", "err"]],
  );
  assert.equal(sectionHealth({ ...status, mqttConnected: null }, findSection).size, 0);
});

test("a dismissed alert leaves no mark, but a plugin that did not start does", () => {
  const pill = { text: "offline", tone: "err" as const };
  const plugins = [{ id: "matter", pill, alertsDismissed: true }];
  assert.equal(sectionHealth({ ...status, plugins }, findSection).size, 0);
  const failed = [{ id: "matter", error: "down", alertsDismissed: true }];
  assert.deepEqual(
    [...sectionHealth({ ...status, plugins: failed }, findSection)],
    [["devices", "err"]],
  );
});
