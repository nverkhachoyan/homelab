function channels(hex: string): number[] {
  return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
}

export function mix(color: string, base: string, amount: number): string {
  const over = channels(color);
  const mixed = channels(base).map((value, i) =>
    Math.round(value + (over[i] - value) * amount)
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${mixed.join("")}`;
}

export function withAlpha(color: string, alpha: number): string {
  return `rgba(${channels(color).join(", ")}, ${alpha})`;
}
