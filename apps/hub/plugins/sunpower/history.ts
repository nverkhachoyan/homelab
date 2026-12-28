import type { HouseMeterMode, SolarHistoryDay, SolarHistoryResponse } from "./types.js";

export interface SolarDay {
  date: string;
  startKwh: number;
  endKwh: number;
  complete: boolean;
}

export interface SolarSample {
  at: string;
  productionKw: number | null;
  productionKwh: number | null;
  houseMeterKw: number | null;
  houseMeterKwh: number | null;
  consumptionKw?: number | null;
}

export interface SolarHistory {
  days: SolarDay[];
  enphaseDays?: SolarDay[];
  consumptionDays?: SolarDay[];
  samples: SolarSample[];
}

const MAX_DAYS = 400;
const SUMMARY_DAYS = 14;
const MAX_SAMPLES = 3 * 24 * 12;

export function localDate(date: Date): string {
  return date.toLocaleDateString("en-CA");
}

function dayBefore(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return localDate(new Date(year, month - 1, day - 1));
}

export function resolvePower(
  productionKw: number | null,
  rawMeterKw: number | null,
  mode: HouseMeterMode = "net-grid",
): { houseMeterKw: number | null; consumptionKw: number | null } {
  if (rawMeterKw === null) {
    return { houseMeterKw: null, consumptionKw: null };
  }
  if (mode === "consumption" || mode === "consumption-inverted") {
    const consumptionKw = Math.max(0, mode === "consumption-inverted" ? -rawMeterKw : rawMeterKw);
    const houseMeterKw = productionKw !== null ? consumptionKw - productionKw : null;
    return { houseMeterKw, consumptionKw };
  }
  const consumptionKw = productionKw !== null ? Math.max(0, productionKw + rawMeterKw) : null;
  return { houseMeterKw: rawMeterKw, consumptionKw };
}

export function recordDay(days: SolarDay[], date: string, lifetimeKwh: number): SolarDay[] {
  const last = days.at(-1);
  if (last?.date === date) {
    return [...days.slice(0, -1), { ...last, endKwh: lifetimeKwh }];
  }
  const consecutive = last?.date === dayBefore(date);
  const day: SolarDay = {
    date,
    startKwh: consecutive && last ? last.endKwh : lifetimeKwh,
    endKwh: lifetimeKwh,
    complete: consecutive,
  };
  return [...days, day].slice(-MAX_DAYS);
}

export function recordSample(samples: SolarSample[], sample: SolarSample): SolarSample[] {
  return [...samples, sample].slice(-MAX_SAMPLES);
}

export function energyOn(days: SolarDay[], date: string): number | null {
  const day = days.find((d) => d.date === date);
  return day?.complete ? Math.max(0, day.endKwh - day.startKwh) : null;
}

export function combineDays(
  series: readonly (readonly SolarDay[])[],
  consumptionDays?: readonly SolarDay[],
  summaryDays = SUMMARY_DAYS,
): SolarHistoryDay[] {
  const byDate = new Map<string, { kwh: number; complete: boolean }>();
  for (const days of series) {
    for (const day of days) {
      const kwh = Math.max(0, day.endKwh - day.startKwh);
      const existing = byDate.get(day.date);
      if (existing) {
        existing.kwh += kwh;
        existing.complete = existing.complete && day.complete;
      } else {
        byDate.set(day.date, { kwh, complete: day.complete });
      }
    }
  }
  const consumedByDate = new Map<string, number>();
  for (const day of consumptionDays ?? []) {
    consumedByDate.set(day.date, Number(Math.max(0, day.endKwh - day.startKwh).toFixed(2)));
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-Math.max(1, summaryDays))
    .map(([date, { kwh, complete }]) => {
      const consumedKwh = consumedByDate.get(date);
      return {
        date,
        kwh: Number(kwh.toFixed(2)),
        ...(consumedKwh !== undefined ? { consumedKwh } : {}),
        complete,
      };
    });
}

export function summarizeHistory(
  history: SolarHistory,
  now: Date,
  houseMeterMode: HouseMeterMode = "net-grid",
  summaryDays = SUMMARY_DAYS,
): SolarHistoryResponse {
  const today = localDate(now);
  const series = history.enphaseDays?.length ? [history.days, history.enphaseDays] : [history.days];
  return {
    samples: history.samples
      .filter((sample) => localDate(new Date(sample.at)) === today)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
      .map((sample) => {
        if (sample.consumptionKw !== undefined) {
          return {
            at: sample.at,
            productionKw: sample.productionKw,
            houseMeterKw: sample.houseMeterKw,
            consumptionKw: sample.consumptionKw,
          };
        }
        const { houseMeterKw, consumptionKw } = resolvePower(
          sample.productionKw,
          sample.houseMeterKw,
          houseMeterMode,
        );
        return {
          at: sample.at,
          productionKw: sample.productionKw,
          houseMeterKw,
          consumptionKw,
        };
      }),
    days: combineDays(series, history.consumptionDays, summaryDays),
  };
}
