import type { SolarStatus } from "./types.js";

/** Less than this is noise from the meter. */
const NOTHING_KW = 0.05;

const kw = (value: number) => `${value.toFixed(1)} kW`;

export type PowerReading = Pick<
  SolarStatus,
  "online" | "productionKw" | "consumptionKw" | "houseMeterKw"
>;

/** What the sun does right now, in a few words. */
export function describeProduction({ online, productionKw }: PowerReading): string {
  if (!online) return "Offline";
  if (productionKw === null) return "Not known";
  return productionKw < NOTHING_KW ? "Making no power" : `Making ${kw(productionKw)}`;
}

/** Where the power goes and where it comes from, as one would say it. */
export function describeUse({
  online,
  productionKw,
  consumptionKw,
  houseMeterKw: grid,
}: PowerReading): string {
  if (!online) return "";
  if (consumptionKw === null) {
    if (grid === null || Math.abs(grid) < NOTHING_KW) return "";
    return grid > 0 ? `${kw(grid)} comes from the grid.` : `${kw(-grid)} goes to the grid.`;
  }
  const home = `Home uses ${kw(consumptionKw)}`;
  if (grid === null) return `${home}.`;
  if (grid <= -NOTHING_KW) return `${home}. The rest goes to the grid.`;
  if (grid < NOTHING_KW) return `${home}, all of it from the sun.`;
  if (!productionKw || productionKw < NOTHING_KW) return `${home}, all from the grid.`;
  return `${home}, ${kw(grid)} of it from the grid.`;
}
