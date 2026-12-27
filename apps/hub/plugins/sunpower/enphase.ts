import { getLocalJson } from "../../server/sdk.js";

const PANEL_READING_MAX_AGE_MS = 30 * 60_000;
const MIN_PANEL_OUTPUT_W = 2;
const DAY_MS = 24 * 60 * 60_000;
const DEFAULT_TOKEN_WARN_DAYS = 30;

export interface EnphaseSettings {
  url: string;
  certificateName: string;
  token: string;
}

export interface EnphaseProductionEntry {
  type?: string;
  measurementType?: string;
  activeCount?: number;
  wNow?: number;
  whLifetime?: number;
}

export interface EnphaseProductionResponse {
  production?: EnphaseProductionEntry[];
}

export interface EnphaseInverterReading {
  serialNumber?: string;
  lastReportDate?: number;
  lastReportWatts?: number;
  maxReportWatts?: number;
}

export interface EnphaseReading {
  productionKw: number | null;
  lifetimeKwh: number | null;
  panelCount: number;
  activePanels: number;
}

function toKw(watts: number | undefined): number | null {
  return typeof watts === "number" && Number.isFinite(watts) ? Math.max(0, watts / 1000) : null;
}

function toKwh(wh: number | undefined): number | null {
  return typeof wh === "number" && Number.isFinite(wh) ? Math.max(0, wh / 1000) : null;
}

export function parseEnphaseReading(
  production: EnphaseProductionResponse,
  inverters: readonly EnphaseInverterReading[],
  nowMs: number,
): EnphaseReading {
  const entries = production.production ?? [];
  const eim = entries.find(
    (entry) =>
      entry.type === "eim" &&
      entry.measurementType === "production" &&
      (entry.activeCount ?? 0) > 0,
  );
  const invSummary = entries.find((entry) => entry.type === "inverters");
  const primary = eim ?? invSummary;

  const activePanels = inverters.filter((inv) => {
    const reportedMs =
      typeof inv.lastReportDate === "number" && Number.isFinite(inv.lastReportDate)
        ? inv.lastReportDate * 1000
        : Number.NaN;
    const watts =
      typeof inv.lastReportWatts === "number" && Number.isFinite(inv.lastReportWatts)
        ? inv.lastReportWatts
        : 0;
    return nowMs - reportedMs < PANEL_READING_MAX_AGE_MS && watts >= MIN_PANEL_OUTPUT_W;
  }).length;

  const panelCount =
    inverters.length > 0
      ? inverters.length
      : typeof invSummary?.activeCount === "number" && Number.isFinite(invSummary.activeCount)
        ? Math.max(0, Math.round(invSummary.activeCount))
        : 0;

  return {
    productionKw: toKw(primary?.wNow),
    lifetimeKwh: toKwh(primary?.whLifetime),
    panelCount,
    activePanels,
  };
}

export async function fetchEnphaseReading(
  settings: EnphaseSettings,
  nowMs: number = Date.now(),
): Promise<EnphaseReading> {
  const options = {
    certificateName: settings.certificateName,
    headers: { Authorization: `Bearer ${settings.token}` },
  };
  const [production, inverters] = await Promise.all([
    getLocalJson<EnphaseProductionResponse>(new URL("/production.json", settings.url), options),
    getLocalJson<EnphaseInverterReading[]>(
      new URL("/api/v1/production/inverters", settings.url),
      options,
    ),
  ]);
  return parseEnphaseReading(production, Array.isArray(inverters) ? inverters : [], nowMs);
}

export function enphaseTokenExpirationMs(token: string): number | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as {
      exp?: unknown;
    };
    return typeof payload.exp === "number" && Number.isFinite(payload.exp)
      ? payload.exp * 1000
      : null;
  } catch {
    return null;
  }
}

export function enphaseTokenAlert(
  token: string,
  options: { warnDays?: number; nowMs?: number } = {},
): string | null {
  const expiresAtMs = enphaseTokenExpirationMs(token);
  if (expiresAtMs === null) return null;

  const warnDays = options.warnDays ?? DEFAULT_TOKEN_WARN_DAYS;
  const nowMs = options.nowMs ?? Date.now();
  const date = new Date(expiresAtMs).toISOString().slice(0, 10);
  const remainingMs = expiresAtMs - nowMs;

  if (remainingMs <= 0) {
    return `Enphase IQ Gateway token expired on ${date}.`;
  }
  if (remainingMs <= warnDays * DAY_MS) {
    const days = Math.ceil(remainingMs / DAY_MS);
    return `Enphase IQ Gateway token expires in ${days} ${days === 1 ? "day" : "days"} (${date}).`;
  }
  return null;
}
