export interface Range {
  min: number;
  max: number;
  step: number;
}

/** The next round value in that direction, so that 37 goes to 40 and then to 50. */
export function stepFrom(value: number, direction: 1 | -1, { min, max, step }: Range): number {
  const next =
    direction > 0 ? Math.floor(value / step) * step + step : Math.ceil(value / step) * step - step;
  return Math.max(min, Math.min(max, next));
}
