import type { ThermostatStatus } from "../types.js";

const MODES: Record<ThermostatStatus["mode"], string> = {
  off: "Turned off",
  heat: "Heat to",
  cool: "Cool to",
  auto: "Keep at",
};

/** What the number between the buttons means. */
export function describeMode({ mode, action }: ThermostatStatus): string {
  if (action === "heating") return "Heating to";
  if (action === "cooling") return "Cooling to";
  return MODES[mode];
}
