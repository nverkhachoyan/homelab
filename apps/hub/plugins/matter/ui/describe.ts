/** A light that is on but cannot be dimmed has no brightness. */
export function describeBrightness(brightness: number | null): string {
  if (brightness === null) return "On";
  return brightness === 0 ? "Off" : `${brightness}%`;
}
