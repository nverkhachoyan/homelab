import {
  errorMessage,
  getLocalJson,
  HttpStatusError,
  type Logger,
  type SqlExecutor,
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
  resolvePower,
  type SolarHistory,
  summarizeHistory,
} from "./history.js";
import type {
  HouseMeterMode,
  SolarArrayStatus,
  SolarHistoryResponse,
  SolarStatus,
} from "./types.js";

const CERTIFICATE_NAME = "pvs.local";
const LOGIN_USER = "ssm_owner";
const PANEL_READING_MAX_AGE_MS = 30 * 60_000;
const MIN_PANEL_OUTPUT_KW = 0.002;
const PRODUCTION_METER_SUFFIX = "p";
const SILENT_ARRAY_PEER_KW = 1.0;
const SILENT_ARRAY_MAX_KW = 0.05;
const PANEL_HEALTH_MIN_KW = 0.8;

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
  houseMeterMode?: HouseMeterMode;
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
  private writeChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly settings: SolarSettings,
    private readonly store: Store<SolarHistory>,
    private readonly log: Logger,
    private readonly db?: SqlExecutor,
  ) {
    this.history = db ? { days: [], samples: [] } : (store.read() ?? { days: [], samples: [] });
  }

  /** Preloads daily totals and recent 5-minute samples from Postgres. */
  async load(): Promise<void> {
    if (!this.db) return;
    const daysRes = await this.db.query<{
      series: "sunpower" | "enphase" | "consumption";
      day: string;
      start_kwh: number;
      end_kwh: number;
      complete: boolean;
    }>("SELECT series, day, start_kwh, end_kwh, complete FROM solar_days ORDER BY day ASC");

    const days: SolarHistory["days"] = [];
    const enphaseDays: SolarHistory["days"] = [];
    const consumptionDays: SolarHistory["days"] = [];
    for (const row of daysRes.rows) {
      const entry = {
        date: row.day,
        startKwh: row.start_kwh,
        endKwh: row.end_kwh,
        complete: row.complete,
      };
      if (row.series === "sunpower") days.push(entry);
      else if (row.series === "enphase") enphaseDays.push(entry);
      else if (row.series === "consumption") consumptionDays.push(entry);
    }

    const samplesRes = await this.db.query<{
      sampled_at: Date | string;
      production_kw: number | null;
      production_kwh: number | null;
      house_meter_kw: number | null;
      house_meter_kwh: number | null;
      consumption_kw: number | null;
    }>(
      `
      SELECT sampled_at, production_kw, production_kwh, house_meter_kw, house_meter_kwh, consumption_kw
      FROM solar_samples
      WHERE sampled_at >= now() - INTERVAL '3 days'
      ORDER BY sampled_at ASC
      `,
    );

    this.history = {
      days,
      ...(enphaseDays.length > 0 ? { enphaseDays } : {}),
      ...(consumptionDays.length > 0 ? { consumptionDays } : {}),
      samples: samplesRes.rows.map((row) => ({
        at:
          row.sampled_at instanceof Date
            ? row.sampled_at.toISOString()
            : new Date(row.sampled_at).toISOString(),
        productionKw: row.production_kw,
        productionKwh: row.production_kwh,
        houseMeterKw: row.house_meter_kw,
        houseMeterKwh: row.house_meter_kwh,
        consumptionKw: row.consumption_kw,
      })),
    };
  }

  async flush(): Promise<void> {
    await this.writeChain;
  }

  private get meterMode(): HouseMeterMode {
    return this.settings.houseMeterMode ?? "net-grid";
  }

  getStatus(now: Date = new Date()): SolarStatus {
    const today = localDate(now);
    const sunpowerToday = energyOn(this.history.days, today);
    const todayConsumedKwh = energyOn(this.history.consumptionDays ?? [], today);

    if (!this.settings.enphase) {
      const productionKw = this.reading?.productionKw ?? null;
      const { houseMeterKw, consumptionKw } = resolvePower(
        productionKw,
        this.reading?.houseMeterKw ?? null,
        this.meterMode,
      );
      const todayNetGridKwh =
        todayConsumedKwh !== null && sunpowerToday !== null
          ? Number((todayConsumedKwh - sunpowerToday).toFixed(2))
          : null;
      return {
        online: Boolean(this.reading) && !this.error,
        error: this.error,
        productionKw,
        todayKwh: sunpowerToday,
        lifetimeKwh: this.reading?.lifetimeKwh ?? null,
        houseMeterKw,
        consumptionKw,
        todayConsumedKwh,
        todayNetGridKwh,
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

    const productionKw = sumNullable(arrays.map((array) => array.productionKw));
    const { houseMeterKw, consumptionKw } = resolvePower(
      productionKw,
      this.reading?.houseMeterKw ?? null,
      this.meterMode,
    );
    const todayKwh =
      sunpowerToday !== null && enphaseToday !== null ? sunpowerToday + enphaseToday : null;
    const todayNetGridKwh =
      todayConsumedKwh !== null && todayKwh !== null
        ? Number((todayConsumedKwh - todayKwh).toFixed(2))
        : null;

    return {
      online: arrays.some((array) => array.online),
      error: errors.length > 0 ? errors.join(" · ") : undefined,
      productionKw,
      todayKwh,
      lifetimeKwh: sumNullable(arrays.map((array) => array.lifetimeKwh)),
      houseMeterKw,
      consumptionKw,
      todayConsumedKwh,
      todayNetGridKwh,
      panelCount: arrays.reduce((sum, array) => sum + array.panelCount, 0),
      activePanels: arrays.reduce((sum, array) => sum + array.activePanels, 0),
      arrays,
      updatedAt: latestTimestamp(arrays.map((array) => array.updatedAt)),
    };
  }

  getHistory(now: Date = new Date(), summaryDays = 14): SolarHistoryResponse {
    const clampedDays = Math.max(1, Math.min(365, summaryDays));
    return summarizeHistory(this.history, now, this.meterMode, clampedDays);
  }

  getAlerts(nowMs: number = Date.now()): string[] {
    const alerts: string[] = [];
    if (this.settings.enphase) {
      const tokenAlert = enphaseTokenAlert(this.settings.enphase.token, { nowMs });
      if (tokenAlert) alerts.push(tokenAlert);
    }

    const status = this.getStatus(new Date(nowMs));
    const arrays = status.arrays ?? [
      {
        id: "sunpower" as const,
        name: "SunPower",
        online: status.online,
        productionKw: status.productionKw,
        todayKwh: status.todayKwh,
        lifetimeKwh: status.lifetimeKwh,
        panelCount: status.panelCount,
        activePanels: status.activePanels,
      },
    ];

    const onlineArrays = arrays.filter((array) => array.online && array.productionKw !== null);
    if (onlineArrays.length >= 2) {
      const strongest = onlineArrays.reduce((best, item) =>
        (item.productionKw ?? 0) > (best.productionKw ?? 0) ? item : best,
      );
      if ((strongest.productionKw ?? 0) >= SILENT_ARRAY_PEER_KW) {
        for (const array of onlineArrays) {
          if (array.id !== strongest.id && (array.productionKw ?? 0) < SILENT_ARRAY_MAX_KW) {
            alerts.push(
              `${array.name} solar array is producing 0.0 kW while ${strongest.name} is at ${(strongest.productionKw ?? 0).toFixed(1)} kW.`,
            );
          }
        }
      }
    }

    for (const array of onlineArrays) {
      if (
        array.panelCount > 0 &&
        (array.productionKw ?? 0) >= PANEL_HEALTH_MIN_KW &&
        array.activePanels > 0 &&
        array.activePanels < array.panelCount
      ) {
        alerts.push(
          `${array.name} solar: only ${array.activePanels} of ${array.panelCount} panels producing (${(array.productionKw ?? 0).toFixed(1)} kW).`,
        );
      }
    }

    return alerts;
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
    const isConsumptionMeter =
      this.meterMode === "consumption" || this.meterMode === "consumption-inverted";
    const consumptionDays =
      sunpowerOk && isConsumptionMeter && this.reading && this.reading.houseMeterKwh !== null
        ? recordDay(this.history.consumptionDays ?? [], date, Math.abs(this.reading.houseMeterKwh))
        : this.history.consumptionDays;

    const productionKw = sumNullable([
      this.reading?.productionKw ?? null,
      this.settings.enphase ? (this.enphaseReading?.productionKw ?? null) : null,
    ]);
    const productionKwh = sumNullable([
      this.reading?.lifetimeKwh ?? null,
      this.settings.enphase ? (this.enphaseReading?.lifetimeKwh ?? null) : null,
    ]);
    const { houseMeterKw, consumptionKw } = resolvePower(
      productionKw,
      this.reading?.houseMeterKw ?? null,
      this.meterMode,
    );

    const sample = {
      at,
      productionKw,
      productionKwh,
      houseMeterKw,
      houseMeterKwh: this.reading?.houseMeterKwh ?? null,
      consumptionKw,
    };

    this.history = {
      days,
      ...(enphaseDays ? { enphaseDays } : {}),
      ...(consumptionDays ? { consumptionDays } : {}),
      samples: recordSample(this.history.samples, sample),
    };

    if (this.db) {
      const db = this.db;
      const dayUpdates: Array<
        ["sunpower" | "enphase" | "consumption", SolarHistory["days"][number]]
      > = [];
      const lastSunpower = days.at(-1);
      if (lastSunpower?.date === date) dayUpdates.push(["sunpower", lastSunpower]);
      const lastEnphase = enphaseDays?.at(-1);
      if (lastEnphase?.date === date) dayUpdates.push(["enphase", lastEnphase]);
      const lastConsumption = consumptionDays?.at(-1);
      if (lastConsumption?.date === date) dayUpdates.push(["consumption", lastConsumption]);

      this.writeChain = this.writeChain
        .then(async () => {
          for (const [series, row] of dayUpdates) {
            await db.query(
              `
              INSERT INTO solar_days (series, day, start_kwh, end_kwh, complete)
              VALUES ($1, $2, $3, $4, $5)
              ON CONFLICT (series, day) DO UPDATE SET
                start_kwh = EXCLUDED.start_kwh,
                end_kwh = EXCLUDED.end_kwh,
                complete = EXCLUDED.complete
              `,
              [series, row.date, row.startKwh, row.endKwh, row.complete],
            );
          }
          await db.query(
            `
            INSERT INTO solar_samples
              (sampled_at, production_kw, production_kwh, house_meter_kw, house_meter_kwh, consumption_kw)
            VALUES ($1, $2, $3, $4, $5, $6)
            ON CONFLICT (sampled_at) DO UPDATE SET
              production_kw = EXCLUDED.production_kw,
              production_kwh = EXCLUDED.production_kwh,
              house_meter_kw = EXCLUDED.house_meter_kw,
              house_meter_kwh = EXCLUDED.house_meter_kwh,
              consumption_kw = EXCLUDED.consumption_kw
            `,
            [
              sample.at,
              sample.productionKw,
              sample.productionKwh,
              sample.houseMeterKw,
              sample.houseMeterKwh,
              sample.consumptionKw,
            ],
          );
        })
        .catch((err) => {
          this.log.warn(`could not persist solar history: ${errorMessage(err)}`);
        });
    } else {
      this.store.write(this.history);
    }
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
