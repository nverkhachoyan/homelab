import { errorMessage, type Logger } from "../../server/sdk.js";
import {
  type CharacteristicIds,
  findCharacteristicIds,
  type HapCharacteristic,
  readValues,
} from "./characteristics.js";
import type { HapClient } from "./hap-client.js";
import type { ThermostatHistory } from "./history.js";
import type {
  HvacAction,
  HvacMode,
  ThermostatControlRequest,
  ThermostatEvent,
  ThermostatStatus,
} from "./types.js";

const HVAC_ACTIONS: readonly HvacAction[] = ["idle", "heating", "cooling"];
export const HVAC_MODES = ["off", "heat", "cool", "auto"] as const satisfies HvacMode[];
const HOMEKIT_STEP_C = 0.5;
const RECONNECT_DELAY_MS = 15_000;
const OFFLINE_GRACE_MS = 5 * 60_000;

export function cToF(c: number): number {
  return Math.round((c * 9) / 5 + 32);
}

export function fToC(f: number): number {
  const celsius = ((f - 32) * 5) / 9;
  return Math.round(celsius / HOMEKIT_STEP_C) * HOMEKIT_STEP_C;
}

interface ThermostatOptions {
  name: string;
  history: ThermostatHistory;
  log: Logger;
  createClient(): HapClient;
  onHvacStarted(action: "heating" | "cooling"): void;
  onHvacStopped?(action: "heating" | "cooling"): void;
  /** Called when the status changes in more than the time it was read. */
  onChange?(): void;
  offlineGraceMs?: number;
  now?: () => number;
}

interface Connection {
  client: HapClient;
  ids: CharacteristicIds;
}

export class Thermostat {
  private connection?: Connection;
  private connecting?: Promise<Connection>;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private hasBaseline = false;
  private offlineSince: number | null = null;
  private status: ThermostatStatus;

  constructor(private readonly options: ThermostatOptions) {
    this.status = {
      online: false,
      name: options.name,
      currentTempF: null,
      targetTempF: null,
      mode: "off",
      action: "idle",
    };
  }

  getStatus(): ThermostatStatus {
    return { ...this.status };
  }

  getAlerts(): string[] {
    const { offlineGraceMs = OFFLINE_GRACE_MS, now = Date.now } = this.options;
    const { online, name } = this.status;
    return !online && this.offlineSince !== null && now() - this.offlineSince >= offlineGraceMs
      ? [`${name} is unreachable.`]
      : [];
  }

  getHistory(limit: number): ThermostatEvent[] {
    return this.options.history.list(limit);
  }

  getHistoryAsync(limit: number): Promise<ThermostatEvent[]> {
    return this.options.history.query(limit);
  }

  async refresh(): Promise<void> {
    try {
      const connection = await this.connect();
      await this.readAll(connection);
    } catch (err) {
      const previous = { ...this.status };
      this.status.online = false;
      this.offlineSince ??= (this.options.now ?? Date.now)();
      this.status.error = errorMessage(err);
      this.reportChange(previous);
      this.options.log.warn(`reading failed: ${this.status.error}`);
      this.disconnect();
      this.scheduleReconnect();
    }
  }

  async control(request: ThermostatControlRequest): Promise<ThermostatStatus> {
    const connection = await this.connect();
    const { client, ids } = connection;
    const targetTempC = request.targetTempF === undefined ? undefined : fToC(request.targetTempF);

    this.options.history.noteHubRequest({
      mode: request.mode,
      targetTempF: targetTempC === undefined ? undefined : cToF(targetTempC),
    });
    await client.setCharacteristics({
      ...(request.mode !== undefined && { [ids.mode]: HVAC_MODES.indexOf(request.mode) }),
      ...(targetTempC !== undefined && { [ids.targetTemp]: targetTempC }),
    });
    await this.readAll(connection);
    return this.getStatus();
  }

  stop(): void {
    clearTimeout(this.reconnectTimer);
    this.disconnect();
  }

  private async connect(): Promise<Connection> {
    if (this.connection) return this.connection;
    this.connecting ??= this.openConnection().finally(() => {
      this.connecting = undefined;
    });
    return this.connecting;
  }

  private async openConnection(): Promise<Connection> {
    const { createClient, log } = this.options;
    const client = createClient();
    const ids = await this.discover(client);

    client.on("event", (event) => {
      const characteristics = (event as { characteristics?: HapCharacteristic[] } | null)
        ?.characteristics;
      if (characteristics) this.applyReading(ids, characteristics);
    });
    client.on("event-disconnect", () => {
      if (this.connection?.client !== client) return;
      log.warn("push connection dropped, reconnecting");
      this.disconnect();
      this.scheduleReconnect();
    });

    this.connection = { client, ids };
    try {
      await client.subscribeCharacteristics(Object.values(ids));
      log.info("subscribed to push updates");
    } catch (err) {
      log.warn(`push updates unavailable, using polling only: ${errorMessage(err)}`);
    }
    return this.connection;
  }

  private async discover(client: HapClient): Promise<CharacteristicIds> {
    try {
      return findCharacteristicIds(await client.getAccessories());
    } catch (err) {
      client.close();
      throw err;
    }
  }

  private disconnect(): void {
    const client = this.connection?.client;
    this.connection = undefined;
    try {
      client?.close();
    } catch (err) {
      this.options.log.warn(`closing the connection failed: ${errorMessage(err)}`);
    }
  }

  private scheduleReconnect(): void {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => void this.refresh(), RECONNECT_DELAY_MS);
  }

  private async readAll({ client, ids }: Connection): Promise<void> {
    const { characteristics } = await client.getCharacteristics(Object.values(ids));
    this.applyReading(ids, characteristics);
  }

  private reportChange(previous: ThermostatStatus): void {
    const keys = ["online", "mode", "action", "currentTempF", "targetTempF", "error"] as const;
    if (keys.some((key) => previous[key] !== this.status[key])) this.options.onChange?.();
  }

  private applyReading(ids: CharacteristicIds, characteristics: HapCharacteristic[]): void {
    const { action, mode, currentTemp, targetTemp } = readValues(ids, characteristics);
    const previous = this.status;
    this.offlineSince = null;
    this.status = {
      online: true,
      name: previous.name,
      action: action === undefined ? previous.action : (HVAC_ACTIONS[action] ?? "idle"),
      mode: mode === undefined ? previous.mode : (HVAC_MODES[mode] ?? "off"),
      currentTempF: currentTemp === undefined ? previous.currentTempF : cToF(currentTemp),
      targetTempF: targetTemp === undefined ? previous.targetTempF : cToF(targetTemp),
      updatedAt: new Date().toISOString(),
    };
    this.reportChange(previous);

    if (!this.hasBaseline) {
      this.hasBaseline = true;
      return;
    }
    this.options.history.record(previous, this.status);
    if (previous.action === "idle" && this.status.action !== "idle") {
      this.options.onHvacStarted(this.status.action);
    } else if (previous.action !== "idle" && this.status.action === "idle") {
      this.options.onHvacStopped?.(previous.action);
    }
  }
}
