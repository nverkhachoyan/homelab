import type { SolarHistoryResponse } from "./types.js";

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
}

export interface SolarHistory {
  days: SolarDay[];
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

export function summarizeHistory(history: SolarHistory, now: Date): SolarHistoryResponse {
  const today = localDate(now);
  return {
    samples: history.samples
      .filter((sample) => localDate(new Date(sample.at)) === today)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
      .map(({ at, productionKw, houseMeterKw }) => ({ at, productionKw, houseMeterKw })),
    days: history.days.slice(-SUMMARY_DAYS).map(({ date, startKwh, endKwh, complete }) => ({
      date,
      kwh: Math.max(0, Number((endKwh - startKwh).toFixed(2))),
      complete,
    })),
  };
}
