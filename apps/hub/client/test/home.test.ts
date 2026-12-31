import assert from "node:assert/strict";
import { test } from "node:test";
import { arrangeHome, type HomePlace, listProblems, withoutAlerts } from "../lib/home.ts";

const places = (...offered: HomePlace[]) =>
  arrangeHome(new Set(offered)).map((row) => row.places.join("+"));

test("the overview has a fixed order, whatever order plugins are in", () => {
  assert.deepEqual(
    places("tasks", "blinds", "energy", "gate", "lights", "scent", "climate", "camera"),
    ["camera+gate", "climate+scent+lights+blinds", "energy", "tasks"],
  );
});

test("what a user may not see leaves no gap", () => {
  assert.deepEqual(places("gate", "climate", "energy"), ["gate", "climate", "energy"]);
  assert.deepEqual(places(), []);
});

const status = { plugins: [], alerts: [], mqttConnected: true };
const label = (id: string) => id.toUpperCase();

test("a house without problems lists none", () => {
  const plugins = [{ id: "alexa", pill: { text: "Alexa connected", tone: "ok" as const } }];
  assert.deepEqual(listProblems({ ...status, plugins }, label), []);
  assert.deepEqual(listProblems({ ...status, mqttConnected: null }, label), []);
});

test("problems are listed once each, with what is broken first", () => {
  const problems = listProblems(
    {
      plugins: [
        { id: "alexa", pill: { text: "Alexa offline", tone: "err" } },
        { id: "unifi", pill: { text: "Network slow", tone: "warn" } },
        { id: "media", error: "TypeError: x is undefined" },
      ],
      alerts: [
        { plugin: "alexa", message: "Sign in to Alexa again." },
        { plugin: "nut-ups", message: "Power is out.", urgent: true },
      ],
      mqttConnected: false,
    },
    label,
  );
  assert.deepEqual(
    problems.map(({ tone, message }) => `${tone} ${message}`),
    [
      "err Power is out.",
      "err MEDIA did not start.",
      "err MQTT is offline.",
      "warn Sign in to Alexa again.",
      "warn Network slow",
    ],
  );
});

test("a plugin that did not start is said once, as something broken", () => {
  const plugins = [{ id: "media", error: "TypeError" }];
  const alerts = [{ id: "a", plugin: "media", message: "The media plugin could not start." }];
  assert.deepEqual(listProblems({ ...status, plugins, alerts }, label), [
    { id: "a", plugin: "media", message: "The media plugin could not start.", tone: "err" },
  ]);
});

test("a dismissed alert goes away without its pill taking its place", () => {
  const before = {
    ...status,
    plugins: [
      { id: "alexa", pill: { text: "Alexa offline", tone: "err" as const } },
      { id: "unifi", pill: { text: "Network slow", tone: "warn" as const } },
    ],
    alerts: [
      { id: "a", plugin: "alexa", message: "Sign in to Alexa again." },
      { id: "b", plugin: "matter", message: "Bedroom is unreachable." },
    ],
  };
  const messages = (ids: string[]) =>
    listProblems(withoutAlerts(before, new Set(ids)), label).map(({ message }) => message);
  assert.deepEqual(messages(["a"]), ["Bedroom is unreachable.", "Network slow"]);
  assert.deepEqual(messages(["a", "b"]), ["Network slow"]);
  assert.equal(withoutAlerts(before, new Set(["gone"])), before);
});
