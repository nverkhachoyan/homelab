export interface Scale {
  min: number;
  max: number;
  step: number;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function snap(value: number, { min, max, step }: Scale): number {
  return clamp(Math.round(value / step) * step, min, max);
}

export function valueAt(ratio: number, scale: Scale): number {
  return snap(scale.min + clamp(ratio, 0, 1) * (scale.max - scale.min), scale);
}

export function ratioOf(value: number, { min, max }: Scale): number {
  return max === min ? 0 : clamp((value - min) / (max - min), 0, 1);
}

export function valueForKey(key: string, value: number, scale: Scale): number | null {
  const { min, max, step } = scale;
  switch (key) {
    case "ArrowRight":
    case "ArrowUp":
      return snap(value + step, scale);
    case "ArrowLeft":
    case "ArrowDown":
      return snap(value - step, scale);
    case "PageUp":
      return snap(value + (max - min) / 10, scale);
    case "PageDown":
      return snap(value - (max - min) / 10, scale);
    case "Home":
      return min;
    case "End":
      return max;
    default:
      return null;
  }
}
