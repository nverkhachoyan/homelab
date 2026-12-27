import {
  errorMessage,
  getLocalJson,
  HttpStatusError,
  type Logger,
  type Store,
} from "../../server/sdk.js";
import {
  type EnphaseReading,
  type EnphaseSettings,
  enphaseTokenAlert,
  fetchEnphaseReading,
} from "./enphase.js";
import {
  energyOn,
  localDate,
  recordDay,
  recordSample,
  type SolarHistory,
  summarizeHistory,
} from "./history.js";
import type { SolarArrayStatus, SolarHistoryResponse, SolarStatus } from "./types.js";

const CERTIFICATE_NAME = "pvs.local";
const LOGIN_USER = "ssm_owner";
const PANEL_READING_MAX_AGE_MS = 30 * 60_000;
const MIN_PANEL_OUTPUT_KW = 0.002;
const PRODUCTION_METER_SUFFIX = "p";

type Variables = Map<string, string>;
type Variable = { name: string; value: string };

export interface SolarReading {
  productionKw: number | null;
  lifetimeKwh: number | null;
  houseMeterKw: number | null;
  houseMeterKwh: number | null;
  panelCount: number;
  activePanels: number;
}

function readNumber(variables: Variables, name: string): number | null {
  const value = Number.parseFloat(variables.get(name) ?? "");
  return Number.isFinite(value) ? value : null;
}

function listDevices(variables: Variables, kind: "meter" | "inverter"): string[] {
  const prefix = `/sys/devices/${kind}/`;
  const devices = new Set<string>();
  for (const name of variables.keys()) {
    if (name.startsWith(prefix)) devices.add(prefix + name.slice(prefix.length).split("/")[0]);
  }
  return [...devices];
}

// After a restart at night the monitor knows no panels, and it answers a query without matches with 400.
export function emptyIfNoMatches(err: unknown): Variable[] {
  if (err instanceof HttpStatusError && err.status === 400) return [];
  throw err;
}

export function parseReading(variables: Variables, nowMs: number): SolarReading {
  const houseMeter = listDevices(variables, "meter").find(
    (meter) => !variables.get(`${meter}/prodMdlNm`)?.endsWith(PRODUCTION_METER_SUFFIX),
  );
  const panels = listDevices(variables, "inverter");
  const activePanels = panels.filter((panel) => {
    const measuredMs = Date.parse(variables.get(`${panel}/msmtEps`) ?? "");
    const outputKw = readNumber(variables, `${panel}/p3phsumKw`) ?? 0;
    return nowMs - measuredMs < PANEL_READING_MAX_AGE_MS && outputKw >= MIN_PANEL_OUTPUT_KW;
  });
  const productionKw = readNumber(variables, "/sys/livedata/pv_p");

  return {
    productionKw: productionKw === null ? null : Math.max(0, productionKw),
    lifetimeKwh: readNumber(variables, "/sys/livedata/pv_en"),
    houseMeterKw: houseMeter ? readNumber(variables, `${houseMeter}/p3phsumKw`) : null,
    houseMeterKwh: houseMeter ? readNumber(variables, `${houseMeter}/netLtea3phsumKwh`) : null,
    panelCount: panels.length,
    activePanels: activePanels.length,
  };
}

function sumNullable(values: ReadonlyArray<number | null>): number | null {
  const present = values.filter((value): value is number => value !== null);
  return present.length > 0 ? present.reduce((sum, value) => sum + value, 0) : null;
}

function latestTimestamp(timestamps: ReadonlyArray<string | undefined>): string | undefined {
  return timestamps
    .filter((value): value is string => Boolean(value))
    .sort((a, b) => Date.parse(a) - Date.parse(b))
    .at(-1);
}

export interface SolarSettings {
  url: string;
  password: string;
  enphase?: EnphaseSettings;
}

export class SolarMonitor {
  private session?: string;
  private reading?: SolarReading;
  private updatedAt?: string;
  private error?: string;
  private enphaseReading?: EnphaseReading;
  private enphaseUpdatedAt?: string;
  private enphaseError?: string;
  private history: SolarHistory;

  constructor(
    private readonly settings: SolarSettings,
    private readonly store: Store<SolarHistory>,
    private readonly log: Logger,
  ) {
    this.history = store.read() ?? { days: [], samples: [] };
  }

  getStatus(now: Date = new Date()): SolarStatus {
    const today = localDate(now);
    const sunpowerToday = energyOn(this.history.days, today);

    if (!this.settings.enphase) {
      return {
        online: Boolean(this.reading) && !this.error,
        error: this.error,
        productionKw: this.reading?.productionKw ?? null,
        todayKwh: sunpowerToday,
        lifetimeKwh: this.reading?.lifetimeKwh ?? null,
        houseMeterKw: this.reading?.houseMeterKw ?? null,
        panelCount: this.reading?.panelCount ?? 0,
        activePanels: this.reading?.activePanels ?? 0,
        updatedAt: this.updatedAt,
      };
    }

    const enphaseToday = energyOn(this.history.enphaseDays ?? [], today);
    const sunpowerArray: SolarArrayStatus = {
      id: "sunpower",
      name: "SunPower",
      online: Boolean(this.reading) && !this.error,
      error: this.error,
      productionKw: this.reading?.productionKw ?? null,
      todayKwh: sunpowerToday,
      lifetimeKwh: this.reading?.lifetimeKwh ?? null,
      panelCount: this.reading?.panelCount ?? 0,
      activePanels: this.reading?.activePanels ?? 0,
      updatedAt: this.updatedAt,
    };
    const enphaseArray: SolarArrayStatus = {
      id: "enphase",
      name: "Enphase",
      online: Boolean(this.enphaseReading) && !this.enphaseError,
      error: this.enphaseError,
      productionKw: this.enphaseReading?.productionKw ?? null,
      todayKwh: enphaseToday,
      lifetimeKwh: this.enphaseReading?.lifetimeKwh ?? null,
      panelCount: this.enphaseReading?.panelCount ?? 0,
      activePanels: this.enphaseReading?.activePanels ?? 0,
      updatedAt: this.enphaseUpdatedAt,
    };
    const arrays = [sunpowerArray, enphaseArray];
    const errors = [
      this.error ? `SunPower: ${this.error}` : null,
      this.enphaseError ? `Enphase: ${this.enphaseError}` : null,
    ].filter((value): value is string => value !== null);

    return {
      online: arrays.some((array) => array.online),
      error: errors.length > 0 ? errors.join(" · ") : undefined,
      productionKw: sumNullable(arrays.map((array) => array.productionKw)),
      todayKwh:
        sunpowerToday !== null && enphaseToday !== null ? sunpowerToday + enphaseToday : null,
      lifetimeKwh: sumNullable(arrays.map((array) => array.lifetimeKwh)),
      houseMeterKw: this.reading?.houseMeterKw ?? null,
      panelCount: arrays.reduce((sum, array) => sum + array.panelCount, 0),
      activePanels: arrays.reduce((sum, array) => sum + array.activePanels, 0),
      arrays,
      updatedAt: latestTimestamp(arrays.map((array) => array.updatedAt)),
    };
  }

  getHistory(now: Date = new Date()): SolarHistoryResponse {
    return summarizeHistory(this.history, now);
  }

  getAlerts(nowMs: number = Date.now()): string[] {
    if (!this.settings.enphase) return [];
    const alert = enphaseTokenAlert(this.settings.enphase.token, { nowMs });
    return alert ? [alert] : [];
  }

  async poll(): Promise<void> {
    const nowMs = Date.now();
    const at = new Date(nowMs).toISOString();

    const [sunpowerOk, enphaseOk] = await Promise.all([
      this.pollSunpower(nowMs, at),
      this.settings.enphase ? this.pollEnphase(this.settings.enphase, nowMs, at) : false,
    ]);

    if (sunpowerOk || enphaseOk) {
      this.record(at, sunpowerOk, enphaseOk);
    }
  }

  private async pollSunpower(nowMs: number, at: string): Promise<boolean> {
    try {
      this.reading = parseReading(await this.fetchVariables(), nowMs);
      this.updatedAt = at;
      this.error = undefined;
      return true;
    } catch (err) {
      this.error = errorMessage(err);
      this.log.warn(`reading failed: ${this.error}`);
      return false;
    }
  }

  private async pollEnphase(enphase: EnphaseSettings, nowMs: number, at: string): Promise<boolean> {
    try {
      this.enphaseReading = await this.fetchEnphase(enphase, nowMs);
      this.enphaseUpdatedAt = at;
      this.enphaseError = undefined;
      return true;
    } catch (err) {
      this.enphaseError = errorMessage(err);
      this.log.warn(`enphase reading failed: ${this.enphaseError}`);
      return false;
    }
  }

  private record(at: string, sunpowerOk: boolean, enphaseOk: boolean): void {
    const date = localDate(new Date(at));
    const days =
      sunpowerOk && this.reading && this.reading.lifetimeKwh !== null
        ? recordDay(this.history.days, date, this.reading.lifetimeKwh)
        : this.history.days;
    const enphaseDays =
      enphaseOk && this.enphaseReading && this.enphaseReading.lifetimeKwh !== null
        ? recordDay(this.history.enphaseDays ?? [], date, this.enphaseReading.lifetimeKwh)
        : this.history.enphaseDays;

    const productionKw = sumNullable([
      this.reading?.productionKw ?? null,
      this.settings.enphase ? (this.enphaseReading?.productionKw ?? null) : null,
    ]);
    const productionKwh = sumNullable([
      this.reading?.lifetimeKwh ?? null,
      this.settings.enphase ? (this.enphaseReading?.lifetimeKwh ?? null) : null,
    ]);

    this.history = {
      days,
      ...(enphaseDays ? { enphaseDays } : {}),
      samples: recordSample(this.history.samples, {
        at,
        productionKw,
        productionKwh,
        houseMeterKw: this.reading?.houseMeterKw ?? null,
        houseMeterKwh: this.reading?.houseMeterKwh ?? null,
      }),
    };
    this.store.write(this.history);
  }

  private fetchEnphase(enphase: EnphaseSettings, nowMs: number): Promise<EnphaseReading> {
    return fetchEnphaseReading(enphase, nowMs);
  }

  private async fetchVariables(): Promise<Variables> {
    const found = [
      ...(await this.query("livedata")),
      ...(await this.query("meter")),
      ...(await this.query("inverter").catch(emptyIfNoMatches)),
    ];
    return new Map(found.map(({ name, value }) => [name, value]));
  }

  private async query(match: string): Promise<Variable[]> {
    const request = async () => {
      this.session ??= await this.login();
      const response = await getLocalJson<{ values: Variable[] }>(
        new URL(`/vars?match=${match}`, this.settings.url),
        { certificateName: CERTIFICATE_NAME, headers: { Cookie: `session=${this.session}` } },
      );
      return response.values;
    };
    try {
      return await request();
    } catch (err) {
      const sessionExpired = err instanceof HttpStatusError && [401, 403].includes(err.status);
      if (!sessionExpired) throw err;
      this.session = undefined;
      return request();
    }
  }

  private async login(): Promise<string> {
    const credentials = Buffer.from(`${LOGIN_USER}:${this.settings.password}`).toString("base64");
    const { session } = await getLocalJson<{ session: string }>(
      new URL("/auth?login", this.settings.url),
      { certificateName: CERTIFICATE_NAME, headers: { Authorization: `basic ${credentials}` } },
    );
    return session;
  }
}
