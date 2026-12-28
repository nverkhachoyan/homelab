import assert from "node:assert/strict";
import { test } from "node:test";
import { nextPreference, parsePreference } from "../theme/preference.ts";

test("the theme cycles from system to dark to light and back", () => {
  assert.equal(nextPreference("system"), "dark");
  assert.equal(nextPreference("dark"), "light");
  assert.equal(nextPreference("light"), "system");
});

test("an unknown saved theme is ignored", () => {
  assert.equal(parsePreference("dark"), "dark");
  assert.equal(parsePreference("sepia"), null);
  assert.equal(parsePreference(null), null);
});
