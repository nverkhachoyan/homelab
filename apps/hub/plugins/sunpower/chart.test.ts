import assert from "node:assert/strict";
import { test } from "node:test";
import { type CurveFrame, curvePaths, nearestPoint, pickTicks, toCurvePoints } from "./chart.js";

const sample = (minute: number, productionKw: number | null, consumptionKw: number | null) => ({
  at: `2026-12-27T12:${String(minute).padStart(2, "0")}:00.000Z`,
  productionKw,
  consumptionKw,
  houseMeterKw: null,
});

const frame: CurveFrame = { width: 100, height: 48, start: 0, end: 10, maxKw: 4 };

test("samples without any reading are left out of the curve", () => {
  const points = toCurvePoints([sample(0, 1, null), sample(5, null, null), sample(10, null, 2)]);
  assert.deepEqual(
    points.map(({ productionKw, consumptionKw }) => [productionKw, consumptionKw]),
    [
      [1, null],
      [null, 2],
    ],
  );
});

test("a curve spans the frame and closes its area at the bottom", () => {
  assert.deepEqual(
    curvePaths(
      [
        { ms: 0, kw: 0 },
        { ms: 10, kw: 4 },
      ],
      frame,
    ),
    { line: "M0.0,44.0L100.0,4.0", area: "M0.0,44.0L100.0,4.0L100.0,48L0.0,48Z" },
  );
  assert.equal(curvePaths([], frame), null);
});

test("one reading, or none above zero, still gives finite coordinates", () => {
  const flat = curvePaths([{ ms: 5, kw: 0 }], { ...frame, start: 5, end: 5, maxKw: 0 });
  assert.equal(flat?.line, "M50.0,44.0L50.0,44.0");
});

test("scrubbing finds the closest reading", () => {
  const points = toCurvePoints([sample(0, 1, null), sample(20, 2, null), sample(30, 3, null)]);
  assert.equal(nearestPoint(points, 0)?.productionKw, 1);
  assert.equal(nearestPoint(points, 0.6)?.productionKw, 2);
  assert.equal(nearestPoint(points, 1)?.productionKw, 3);
  assert.equal(nearestPoint([], 0.5), null);
});

test("ticks keep both ends", () => {
  const days = Array.from({ length: 90 }, (_, i) => i);
  assert.deepEqual(pickTicks(days, 4), [0, 30, 59, 89]);
  assert.deepEqual(pickTicks([1, 2], 4), [1, 2]);
});
