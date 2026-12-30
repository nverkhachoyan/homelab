import { errorMessage, type Logger, type NotifyRequest } from "../../server/sdk.js";
import type { UpsStatus } from "./types.js";
import type { UpsVariables } from "./upsd.js";

const FAILURE_THRESHOLD = 2;

export type UpsReading = Pick<
  UpsStatus,
  | "statusTokens"
  | "onBattery"
  | "lowBattery"
  | "replaceBattery"
  | "batteryPercent"
  | "loadPercent"
  | "runtimeSeconds"
  | "inputVoltage"
  | "model"
>;

export interface UpsMonitorOptions {
  name: string;
  log: Logger;
  query(): Promise<UpsVariables>;
  notify(request: NotifyRequest): Promise<unknown>;
  onChange(): void;
}

function readNumber(value: string | undefined): number | null {
  const number = Number.parseFloat(value ?? "");
  return Number.isFinite(number) ? number : null;
}

export function parseReading(variables: UpsVariables): UpsReading {
  const statusTokens = (variables["ups.status"] ?? "").split(/\s+/).filter(Boolean);
  return {
    statusTokens,
    onBattery: statusTokens.includes("OB"),
    lowBattery: statusTokens.includes("LB"),
    replaceBattery: statusTokens.includes("RB"),
    batteryPercent: readNumber(variables["battery.charge"]),
    loadPercent: readNumber(variables["ups.load"]),
    runtimeSeconds: readNumber(variables["battery.runtime"]),
    inputVoltage: readNumber(variables["input.voltage"]),
    model: variables["ups.model"] ?? variables["device.model"] ?? null,
  };
}

function formatCharge(percent: number | null): string {
  return percent === null ? "" : ` (${percent}%)`;
}

export class UpsMonitor {
  private reading?: UpsReading;
  private updatedAt?: string;
  private error?: string;
  private consecutiveFailures = 0;
  /** The last known power state, which transitions are measured against. */
  private power?: { onBattery: boolean; lowBattery: boolean };
  private published?: string;

  constructor(private readonly options: UpsMonitorOptions) {}

  getStatus(): UpsStatus {
    return {
      name: this.options.name,
      online: Boolean(this.reading) && !this.error,
      error: this.error,
      statusTokens: this.reading?.statusTokens ?? [],
      onBattery: this.reading?.onBattery ?? false,
      lowBattery: this.reading?.lowBattery ?? false,
      replaceBattery: this.reading?.replaceBattery ?? false,
      batteryPercent: this.reading?.batteryPercent ?? null,
      loadPercent: this.reading?.loadPercent ?? null,
      runtimeSeconds: this.reading?.runtimeSeconds ?? null,
      inputVoltage: this.reading?.inputVoltage ?? null,
      model: this.reading?.model ?? null,
      updatedAt: this.updatedAt,
    };
  }

  getAlerts(): Array<string | { message: string; urgent: boolean }> {
    const { name } = this.options;
    if (this.consecutiveFailures >= FAILURE_THRESHOLD) return [`UPS ${name} is unreachable.`];
    if (!this.reading) return [];
    const { onBattery, lowBattery, replaceBattery, batteryPercent } = this.reading;
    const charge = formatCharge(batteryPercent);
    return [
      ...(onBattery ? [{ message: `${name} is running on battery${charge}.`, urgent: true }] : []),
      ...(lowBattery
        ? [{ message: `${name} battery is critically low${charge}.`, urgent: true }]
        : []),
      ...(replaceBattery ? [`${name} battery needs replacement.`] : []),
    ];
  }

  async poll(): Promise<void> {
    try {
      const reading = parseReading(await this.options.query());
      this.reading = reading;
      this.updatedAt = new Date().toISOString();
      this.error = undefined;
      this.consecutiveFailures = 0;
      this.track(reading);
    } catch (err) {
      this.error = errorMessage(err);
      this.consecutiveFailures += 1;
      this.options.log.warn(`status failed: ${this.error}`);
    }
    this.publish();
  }

  private track(reading: UpsReading): void {
    const { statusTokens, lowBattery, batteryPercent } = reading;
    // A status with neither token, such as "WAIT", says nothing about the power source.
    if (!statusTokens.includes("OB") && !statusTokens.includes("OL")) return;
    const previous = this.power;
    this.power = { onBattery: reading.onBattery, lowBattery };
    // The first reading is the baseline, so a restart of the hub announces nothing.
    if (!previous) return;

    const { name } = this.options;
    const charge = formatCharge(batteryPercent);
    if (lowBattery && !previous.lowBattery) {
      this.announce(`${name} battery is critically low${charge}.`, true);
    } else if (reading.onBattery && !previous.onBattery) {
      this.announce(`Power lost. ${name} is running on battery${charge}.`, true);
    }
    if (!reading.onBattery && previous.onBattery) {
      this.announce(`Power restored to ${name}.`, false);
    }
  }

  private announce(message: string, urgent: boolean): void {
    // Not awaited, so a slow speaker cannot delay polling.
    this.options.notify({ mode: "announce", urgent, message }).catch((err: unknown) => {
      this.options.log.warn(`announcement failed: ${errorMessage(err)}`);
    });
  }

  private publish(): void {
    const { updatedAt: _updatedAt, ...status } = this.getStatus();
    const snapshot = JSON.stringify([status, this.getAlerts()]);
    if (snapshot === this.published) return;
    this.published = snapshot;
    this.options.onChange();
  }
}
