import { errorMessage, type Logger } from "../../server/sdk.js";
import { type MatterClient, OFFLINE_GRACE_MS, retry, toNumber } from "./matter-client.js";
import type { LightCommand, LightStatus } from "./types.js";

const ON_OFF = 6;
const LEVEL = 8;
const COLOR = 768;
const MAX_LEVEL = 254;
const HUE_SATURATION_MODE = 0;
const TEMPERATURE_MODE = 2;

const ATTRIBUTES = {
  on: "6/0",
  level: "8/0",
  hue: "768/0",
  saturation: "768/1",
  mireds: "768/7",
  mode: "768/8",
  minMireds: "768/16395",
  maxMireds: "768/16396",
} as const;

const INSTANTLY = { transitionTime: 0, optionsMask: 0, optionsOverride: 0 };

export interface LightOptions {
  name: string;
  nodeId: number;
  endpoint: number;
  client: MatterClient;
  log: Logger;
  offlineGraceMs?: number;
  now?: () => number;
}

/** Matter counts white tones in mireds, which is a million divided by the kelvin. */
const convertTemperature = (value: number) => Math.round(1_000_000 / value);

function toBrightness(level: number | null): number | null {
  return level === null ? null : Math.max(1, Math.round((level / MAX_LEVEL) * 100));
}

export class Light {
  readonly id: string;
  private status: LightStatus;
  private commandCount = 0;
  private pushCount = 0;
  private offlineSince: number | null = null;
  /** True while the Matter server has explicitly reported this node unavailable. */
  private serverOffline = false;
  /** The latest known value of each attribute, by path. */
  private attributes: Record<string, unknown> = {};
  /** Revision at which each attribute path was last updated by a push. */
  private readonly pathRevisions = new Map<string, number>();

  constructor(private readonly options: LightOptions) {
    this.id = `${options.nodeId}-${options.endpoint}`;
    this.status = {
      id: this.id,
      name: options.name,
      online: false,
      on: false,
      brightness: null,
      hasColor: false,
      hue: null,
      kelvin: null,
      kelvinRange: null,
    };
  }

  getStatus(): LightStatus {
    return { ...this.status };
  }

  getAlerts(): string[] {
    const { name, offlineGraceMs = OFFLINE_GRACE_MS, now = Date.now } = this.options;
    return !this.status.online &&
      this.offlineSince !== null &&
      now() - this.offlineSince >= offlineGraceMs
      ? [`${name} is unreachable.`]
      : [];
  }

  /** Takes over changes the server pushed, for this endpoint or any other of the node. */
  applyAttributes(attributes: Record<string, unknown>, available?: boolean): void {
    if (available === false) {
      this.serverOffline = true;
      this.pushCount += 1;
      this.markOffline();
      this.status = { ...this.status, online: false, error: undefined };
      return;
    }
    const own = this.paths().filter((path) => path in attributes);
    if (own.length === 0 && available === undefined) return;
    this.serverOffline = false;
    this.pushCount += 1;
    for (const path of own) this.pathRevisions.set(path, this.pushCount);
    this.attributes = {
      ...this.attributes,
      ...Object.fromEntries(own.map((path) => [path, attributes[path]])),
    };
    // Without a single known value there is no state to show yet.
    if (Object.keys(this.attributes).length > 0) this.status = this.toStatus();
  }

  async refresh(): Promise<void> {
    const { client, nodeId, name, log } = this.options;
    // While listening, the Matter server manages reconnection and pushes updates when it returns.
    if (this.serverOffline && client.isListening?.()) return;
    const startedAt = this.commandCount;
    const pushesBefore = this.pushCount;
    const revisionsBefore = new Map(this.pathRevisions);
    try {
      const values = await retry(() => client.read(nodeId, this.paths()));
      // A command sent in the meantime makes this reading out of date.
      if (startedAt !== this.commandCount) return;
      this.serverOffline = false;
      // Changes pushed in the meantime are newer than this reading, even if a value bounced back.
      const pushed = Object.entries(this.attributes).filter(
        ([path]) => (this.pathRevisions.get(path) ?? 0) > (revisionsBefore.get(path) ?? 0),
      );
      this.attributes = { ...values, ...Object.fromEntries(pushed) };
      this.status = this.toStatus();
    } catch (err) {
      if (startedAt !== this.commandCount || pushesBefore !== this.pushCount) return;
      const error = errorMessage(err);
      log.warn(`reading ${name} failed: ${error}`);
      this.markOffline();
      this.status = { ...this.status, online: false, error };
    }
  }

  async control(command: LightCommand): Promise<LightStatus> {
    this.commandCount += 1;
    await this.send(command);
    this.serverOffline = false;
    await this.refresh();
    return this.getStatus();
  }

  private markOffline(): void {
    this.offlineSince ??= (this.options.now ?? Date.now)();
  }

  private paths(): string[] {
    return Object.values(ATTRIBUTES).map((attribute) => `${this.options.endpoint}/${attribute}`);
  }

  private toStatus(): LightStatus {
    const { endpoint } = this.options;
    const value = (key: keyof typeof ATTRIBUTES) =>
      this.attributes[`${endpoint}/${ATTRIBUTES[key]}`];
    const read = (key: keyof typeof ATTRIBUTES) => toNumber(value(key));

    const mode = read("mode");
    const hue = read("hue");
    const mireds = read("mireds");
    const minMireds = read("minMireds");
    const maxMireds = read("maxMireds");
    this.offlineSince = null;
    return {
      ...this.status,
      online: true,
      on: value("on") === true,
      brightness: toBrightness(read("level")),
      hasColor: hue !== null,
      hue:
        mode === HUE_SATURATION_MODE && hue !== null && read("saturation") !== 0
          ? Math.round((hue / MAX_LEVEL) * 360)
          : null,
      kelvin: mode === TEMPERATURE_MODE && mireds ? convertTemperature(mireds) : null,
      kelvinRange:
        minMireds && maxMireds
          ? { min: convertTemperature(maxMireds), max: convertTemperature(minMireds) }
          : null,
      updatedAt: new Date().toISOString(),
      error: undefined,
    };
  }

  private async send(command: LightCommand): Promise<void> {
    switch (command.action) {
      case "on":
        return this.invoke(ON_OFF, "On");
      case "off":
        return this.invoke(ON_OFF, "Off");
      case "brightness":
        return this.invoke(LEVEL, "MoveToLevelWithOnOff", {
          level: Math.round((command.brightness / 100) * MAX_LEVEL),
          ...INSTANTLY,
        });
      case "color":
        // Lights ignore color commands while they are off.
        await this.invoke(ON_OFF, "On");
        return this.invoke(COLOR, "MoveToHueAndSaturation", {
          hue: Math.round((command.hue / 360) * MAX_LEVEL),
          saturation: MAX_LEVEL,
          ...INSTANTLY,
        });
      case "white":
        await this.invoke(ON_OFF, "On");
        return this.invoke(COLOR, "MoveToColorTemperature", {
          colorTemperatureMireds: convertTemperature(command.kelvin),
          ...INSTANTLY,
        });
    }
  }

  private invoke(cluster: number, name: string, payload?: Record<string, unknown>): Promise<void> {
    const { client, nodeId, endpoint } = this.options;
    return client.invoke({ nodeId, endpoint, cluster, name, payload });
  }
}
