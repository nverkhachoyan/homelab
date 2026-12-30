import assert from "node:assert/strict";
import { test } from "node:test";
import { arrangeHome, type HomePlace, listProblems } from "../lib/home.ts";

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
