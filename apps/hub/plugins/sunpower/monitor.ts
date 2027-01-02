import {
  asc,
  errorMessage,
  getLocalJson,
  gte,
  HttpStatusError,
  type HubDb,
  type Logger,
  solarDays,
  solarSamples,
  sql,
  WriteQueue,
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

function describeArray(
  id: SolarArrayStatus["id"],
  name: string,
  { reading, error, updatedAt }: { reading?: EnphaseReading; error?: string; updatedAt?: string },
  todayKwh: number | null,
): SolarArrayStatus {
  return {
    id,
    name,
    online: Boolean(reading) && !error,
    error,
    productionKw: reading?.productionKw ?? null,
    todayKwh,
    lifetimeKwh: reading?.lifetimeKwh ?? null,
    panelCount: reading?.panelCount ?? 0,
    activePanels: reading?.activePanels ?? 0,
    updatedAt,
  };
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
  private history: SolarHistory = { days: [], samples: [] };
  private readonly writes: WriteQueue;

  constructor(
    private readonly settings: SolarSettings,
    private readonly log: Logger,
    private readonly db?: HubDb,
  ) {
    this.writes = new WriteQueue(log);
  }

  /** Preloads daily totals and recent 5-minute samples from Postgres. */
  async load(): Promise<void> {
    if (!this.db) return;
    const daysRows = await this.db.select().from(solarDays).orderBy(asc(solarDays.day));

    const days: SolarHistory["days"] = [];
    const enphaseDays: SolarHistory["days"] = [];
    const consumptionDays: SolarHistory["days"] = [];
    for (const row of daysRows) {
      const entry = {
        date: row.day,
        startKwh: row.startKwh,
        endKwh: row.endKwh,
        complete: row.complete,
      };
      if (row.series === "sunpower") days.push(entry);
      else if (row.series === "enphase") enphaseDays.push(entry);
      else if (row.series === "consumption") consumptionDays.push(entry);
    }

    const cutoff = new Date(Date.now() - 3 * 24 * 60 * 60_000);
    const samplesRows = await this.db
      .select()
      .from(solarSamples)
      .where(gte(solarSamples.sampledAt, cutoff))
      .orderBy(asc(solarSamples.sampledAt));

    this.history = {
      days,
      ...(enphaseDays.length > 0 ? { enphaseDays } : {}),
      ...(consumptionDays.length > 0 ? { consumptionDays } : {}),
      samples: samplesRows.map((row) => ({
        at: row.sampledAt.toISOString(),
        productionKw: row.productionKw,
        productionKwh: row.productionKwh,
        houseMeterKw: row.houseMeterKw,
        houseMeterKwh: row.houseMeterKwh,
        consumptionKw: row.consumptionKw,
      })),
    };
  }

  async flush(): Promise<void> {
    await this.writes.flush();
  }

  private get meterMode(): HouseMeterMode {
    return this.settings.houseMeterMode ?? "net-grid";
  }

  /** Each array's own numbers. Enphase is only there when it is configured. */
  private listArrays(today: string): SolarArrayStatus[] {
    const sunpower = describeArray(
      "sunpower",
      "SunPower",
      { reading: this.reading, error: this.error, updatedAt: this.updatedAt },
      energyOn(this.history.days, today),
    );
    if (!this.settings.enphase) return [sunpower];
    const enphase = describeArray(
      "enphase",
      "Enphase",
      {
        reading: this.enphaseReading,
        error: this.enphaseError,
        updatedAt: this.enphaseUpdatedAt,
      },
      energyOn(this.history.enphaseDays ?? [], today),
    );
    return [sunpower, enphase];
  }

  getStatus(now: Date = new Date()): SolarStatus {
    const today = localDate(now);
    const arrays = this.listArrays(today);
    const hasEnphase = Boolean(this.settings.enphase);
    const errors = arrays.flatMap(({ name, error }) => (error ? [`${name}: ${error}`] : []));
    const todayConsumedKwh = energyOn(this.history.consumptionDays ?? [], today);
    const todayKwh = arrays.every((array) => array.todayKwh !== null)
      ? sumNullable(arrays.map((array) => array.todayKwh))
      : null;
    const productionKw = sumNullable(arrays.map((array) => array.productionKw));
    const { houseMeterKw, consumptionKw } = resolvePower(
      productionKw,
      this.reading?.houseMeterKw ?? null,
      this.meterMode,
    );
    const todayNetGridKwh =
      todayConsumedKwh !== null && todayKwh !== null
        ? Number((todayConsumedKwh - todayKwh).toFixed(2))
        : null;

    return {
      online: arrays.some((array) => array.online),
      error: hasEnphase ? errors.join(" · ") || undefined : this.error,
      productionKw,
      todayKwh,
      lifetimeKwh: sumNullable(arrays.map((array) => array.lifetimeKwh)),
      houseMeterKw,
      consumptionKw,
      todayConsumedKwh,
      todayNetGridKwh,
      panelCount: arrays.reduce((sum, array) => sum + array.panelCount, 0),
      activePanels: arrays.reduce((sum, array) => sum + array.activePanels, 0),
      ...(hasEnphase ? { arrays } : {}),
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

    const arrays = this.listArrays(localDate(new Date(nowMs)));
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

      this.writes.enqueue("persisting solar history", async () => {
        for (const [series, row] of dayUpdates) {
          await db
            .insert(solarDays)
            .values({
              series,
              day: row.date,
              startKwh: row.startKwh,
              endKwh: row.endKwh,
              complete: row.complete,
            })
            .onConflictDoUpdate({
              target: [solarDays.series, solarDays.day],
              set: {
                startKwh: sql`excluded.start_kwh`,
                endKwh: sql`excluded.end_kwh`,
                complete: sql`excluded.complete`,
              },
            });
        }
        await db
          .insert(solarSamples)
          .values({
            sampledAt: new Date(sample.at),
            productionKw: sample.productionKw,
            productionKwh: sample.productionKwh,
            houseMeterKw: sample.houseMeterKw,
            houseMeterKwh: sample.houseMeterKwh,
            consumptionKw: sample.consumptionKw,
          })
          .onConflictDoUpdate({
            target: solarSamples.sampledAt,
            set: {
              productionKw: sql`excluded.production_kw`,
              productionKwh: sql`excluded.production_kwh`,
              houseMeterKw: sql`excluded.house_meter_kw`,
              houseMeterKwh: sql`excluded.house_meter_kwh`,
              consumptionKw: sql`excluded.consumption_kw`,
            },
          });
      });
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
