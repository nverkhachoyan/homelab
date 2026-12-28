import assert from "node:assert/strict";
import { test } from "node:test";
import { ratioOf, valueAt, valueForKey } from "../../plugins/matter/ui/scale.ts";
import { parseMoves, parsePercent, parseTime } from "../../plugins/matter/ui/schedule.ts";

const kelvin = { min: 2202, max: 6535, step: 50 };
const percent = { min: 0, max: 100, step: 1 };

test("a slider position snaps to the step but still reaches both ends", () => {
  assert.equal(valueAt(0, kelvin), 2202);
  assert.equal(valueAt(1, kelvin), 6535);
  assert.equal(valueAt(0.5, kelvin), 4350);
  assert.equal(valueAt(-3, percent), 0);
  assert.equal(valueAt(3, percent), 100);
});

test("values outside the scale stay on the track", () => {
  assert.equal(ratioOf(360, { min: 0, max: 359, step: 1 }), 1);
  assert.equal(ratioOf(25, percent), 0.25);
  assert.equal(ratioOf(5, { min: 5, max: 5, step: 1 }), 0);
});

test("keys move the slider within its scale", () => {
  assert.equal(valueForKey("ArrowRight", 50, percent), 51);
  assert.equal(valueForKey("PageDown", 5, percent), 0);
  assert.equal(valueForKey("End", 5, percent), 100);
  assert.equal(valueForKey("Tab", 5, percent), null);
});

test("times can be typed with or without a colon", () => {
  assert.equal(parseTime("19:00"), "19:00");
  assert.equal(parseTime("7:30"), "07:30");
  assert.equal(parseTime("730"), "07:30");
  assert.equal(parseTime("1930"), "19:30");
  for (const invalid of ["", "7", "24:00", "12:60", "1:2:3"])
    assert.equal(parseTime(invalid), null);
});

test("percentages are whole numbers up to 100", () => {
  assert.equal(parsePercent("0"), 0);
  assert.equal(parsePercent("100"), 100);
  for (const invalid of ["", "101", "5.5", "-1"]) assert.equal(parsePercent(invalid), null);
});

test("a schedule is only saved when every move is valid and at its own time", () => {
  const morning = { id: 1, at: "730", openPercent: "100" };
  assert.deepEqual(parseMoves([morning, { id: 2, at: "19:00", openPercent: "0" }]).moves, [
    { at: "07:30", openPercent: 100 },
    { at: "19:00", openPercent: 0 },
  ]);
  assert.match(parseMoves([{ ...morning, at: "7" }]).error ?? "", /HH:MM/);
  assert.match(parseMoves([{ ...morning, openPercent: "" }]).error ?? "", /0 to 100/);
  assert.match(parseMoves([morning, { ...morning, id: 2, at: "07:30" }]).error ?? "", /07:30/);
});
