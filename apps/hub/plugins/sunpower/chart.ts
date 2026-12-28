import type { SolarHistoryResponse } from "./types.js";

const EDGE = 4;

export interface CurvePoint {
  at: string;
  ms: number;
  productionKw: number | null;
  consumptionKw: number | null;
}

export interface CurveFrame {
  width: number;
  height: number;
  start: number;
  end: number;
  maxKw: number;
}

export function toCurvePoints(samples: SolarHistoryResponse["samples"]): CurvePoint[] {
  return samples
    .filter((sample) => sample.productionKw !== null || sample.consumptionKw !== null)
    .map(({ at, productionKw, consumptionKw }) => ({
      at,
      ms: Date.parse(at),
      productionKw,
      consumptionKw,
    }));
}

export function curveX(ms: number, { start, end, width }: CurveFrame): number {
  return end > start ? ((ms - start) / (end - start)) * width : width / 2;
}

export function curveY(kw: number, { maxKw, height }: CurveFrame): number {
  return height - EDGE - (maxKw > 0 ? kw / maxKw : 0) * (height - 2 * EDGE);
}

/** SVG path data for a line, plus the area below it. */
export function curvePaths(
  readings: ReadonlyArray<{ ms: number; kw: number }>,
  frame: CurveFrame,
): { line: string; area: string } | null {
  if (readings.length === 0) return null;
  const points = readings.map(({ ms, kw }) => ({
    x: curveX(ms, frame).toFixed(1),
    y: curveY(kw, frame).toFixed(1),
  }));
  // A single reading still gets a line, which round caps turn into a dot.
  if (points.length === 1) points.push(points[0]);
  const line = `M${points.map(({ x, y }) => `${x},${y}`).join("L")}`;
  const last = points[points.length - 1];
  return { line, area: `${line}L${last.x},${frame.height}L${points[0].x},${frame.height}Z` };
}

export function nearestPoint(points: CurvePoint[], ratio: number): CurvePoint | null {
  if (points.length === 0) return null;
  const start = points[0].ms;
  const target = start + ratio * (points[points.length - 1].ms - start);
  return points.reduce((best, point) =>
    Math.abs(point.ms - target) < Math.abs(best.ms - target) ? point : best,
  );
}

/** Evenly spread items, always with the first and the last one. */
export function pickTicks<T>(items: T[], count: number): T[] {
  if (items.length <= count) return items;
  return Array.from(
    { length: count },
    (_, i) => items[Math.round((i * (items.length - 1)) / (count - 1))],
  );
}
