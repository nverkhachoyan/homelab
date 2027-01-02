import { setTimeout as delay } from "node:timers/promises";
import { errorMessage, type Logger } from "../../server/sdk.js";
import {
  isUnknownEndpoint,
  type MatterClient,
  OFFLINE_GRACE_MS,
  retry,
  toNumber,
} from "./matter-client.js";
import type { BlindsCommand, BlindsStatus } from "./types.js";

const WINDOW_COVERING = 258;
const FOLLOW_INTERVAL_MS = 2_000;
/** How often to check on moving blinds while the server pushes their changes. */
const FALLBACK_INTERVAL_MS = 15_000;
const FOLLOW_LIMIT_MS = 90_000;
const LOW_BATTERY_PERCENT = 15;

const ATTRIBUTES = {
  moving: "258/10",
  target: "258/11",
  position: "258/14",
  battery: "47/12",
} as const;

/** What the server must know about a blind before it accepts commands for it. */
const STRUCTURE = ["29/0", "29/1", "258/65533", "258/65532", "258/65529"];

const COMMAND_NAMES = {
  open: "UpOrOpen",
  close: "DownOrClose",
  stop: "StopMotion",
  position: "GoToLiftPercentage",
} as const satisfies Record<BlindsCommand["action"], string>;

export interface BlindsOptions {
  name: string;
  nodeId: number;
  endpoint: number;
  client: MatterClient;
  log: Logger;
  followIntervalMs?: number;
  fallbackIntervalMs?: number;
  offlineGraceMs?: number;
  now?: () => number;
}

/** The latest move, until the blinds have arrived. */
interface Motion {
  action: BlindsCommand["action"];
  /** The blinds have reported since the command where they are going. */
  sawTarget: boolean;
  /** The blinds have reported since the command that they are moving. */
  sawMoving: boolean;
  /** The blinds have reported since the command that they stand still. */
  stopped: boolean;
  following: boolean;
  abort: AbortController;
}

/** Matter counts how closed blinds are, in hundredths of a percent. */
function toOpenPercent(value: unknown): number | null {
  const hundredths = toNumber(value);
  return hundredths === null ? null : 100 - Math.round(hundredths / 100);
}

/** Where a command sends the blinds. Only they know where a stop leaves them. */
function toTarget(command: BlindsCommand): number | null {
  if (command.action === "position") return command.openPercent;
  return command.action === "stop" ? null : command.action === "open" ? 100 : 0;
}

export class Blinds {
  readonly id: string;
  private status: BlindsStatus;
  private latestCommand = 0;
  private pushCount = 0;
  private motion?: Motion;
  private offlineSince: number | null = null;
  /** True while the Matter server has explicitly reported this node unavailable. */
  private serverOffline = false;

  constructor(private readonly options: BlindsOptions) {
    this.id = `${options.nodeId}-${options.endpoint}`;
    this.status = {
      id: this.id,
      name: options.name,
      online: false,
      openPercent: null,
      targetPercent: null,
      moving: false,
      batteryPercent: null,
    };
  }

  getStatus(): BlindsStatus {
    return { ...this.status };
  }

  getAlerts({ includeUnreachable = true } = {}): string[] {
    const { name, online, batteryPercent } = this.status;
    const { offlineGraceMs = OFFLINE_GRACE_MS, now = Date.now } = this.options;
    const alerts: string[] = [];
    if (batteryPercent !== null && batteryPercent <= LOW_BATTERY_PERCENT) {
      alerts.push(`${name}: the battery is at ${batteryPercent}%.`);
    }
    const isLost =
      !online && this.offlineSince !== null && now() - this.offlineSince >= offlineGraceMs;
    if (includeUnreachable && isLost) alerts.push(`${name} is unreachable.`);
    return alerts;
  }

  /** Takes over changes the server pushed, for this endpoint or any other of the node. */
  applyAttributes(attributes: Record<string, unknown>, available?: boolean): void {
    if (available === false) {
      this.serverOffline = true;
      this.pushCount += 1;
      this.markOffline();
      this.status = { ...this.status, online: false, moving: false, error: undefined };
      return;
    }
    const read = (attribute: string) => attributes[this.path(attribute)];
    const operation = toNumber(read(ATTRIBUTES.moving));
    const position = toOpenPercent(read(ATTRIBUTES.position));
    const target = toOpenPercent(read(ATTRIBUTES.target));
    const battery = toNumber(read(ATTRIBUTES.battery));
    const values = [operation, position, target, battery];
    if (available === undefined && values.every((value) => value === null)) return;

    this.serverOffline = false;
    this.pushCount += 1;
    this.offlineSince = null;
    this.status = {
      ...this.status,
      online: true,
      openPercent: position ?? this.status.openPercent,
      targetPercent: target ?? this.status.targetPercent,
      batteryPercent: battery === null ? this.status.batteryPercent : Math.round(battery / 2),
      updatedAt: new Date().toISOString(),
      error: undefined,
    };
    const { motion } = this;
    if (motion && target !== null) motion.sawTarget = true;
    if (motion && operation !== null) {
      if (operation === 0) motion.stopped = true;
      else motion.sawMoving = true;
    }
    if (!motion?.following) {
      if (operation !== null) this.status.moving = operation !== 0;
      return;
    }
    this.status.moving = !this.hasArrived(motion);
    if (!this.status.moving) this.endMotion();
  }

  async refresh(): Promise<void> {
    // While listening, the Matter server manages reconnection and pushes updates when it returns.
    if (this.serverOffline && this.options.client.isListening?.()) return;
    const pushesBefore = this.pushCount;
    try {
      const values = await retry(() => this.read(Object.values(ATTRIBUTES)));
      const position = toOpenPercent(values[this.path(ATTRIBUTES.position)]);
      const battery = toNumber(values[this.path(ATTRIBUTES.battery)]);
      // Changes pushed in the meantime are newer than this reading.
      if (pushesBefore !== this.pushCount) return;
      this.serverOffline = false;
      this.offlineSince = null;
      this.status = {
        ...this.status,
        online: true,
        openPercent: position,
        targetPercent: toOpenPercent(values[this.path(ATTRIBUTES.target)]),
        moving: values[this.path(ATTRIBUTES.moving)] !== 0,
        // Matter counts batteries in half percents.
        batteryPercent: battery === null ? this.status.batteryPercent : Math.round(battery / 2),
        updatedAt: new Date().toISOString(),
        error: undefined,
      };
    } catch (err) {
      if (pushesBefore !== this.pushCount) return;
      this.markOffline();
      this.status = { ...this.status, online: false, moving: false, error: errorMessage(err) };
      this.options.log.warn(`reading ${this.options.name} failed: ${this.status.error}`);
    }
  }

  async control(command: BlindsCommand): Promise<BlindsStatus> {
    const id = ++this.latestCommand;
    const isLatest = () => id === this.latestCommand;
    this.endMotion();
    // Set up before sending, as the blinds may report back before the command is answered.
    const motion: Motion = {
      action: command.action,
      sawTarget: false,
      sawMoving: false,
      stopped: false,
      following: false,
      abort: new AbortController(),
    };
    this.motion = motion;
    try {
      // Repeating a command is harmless, unless a newer one such as "stop" has replaced it.
      await retry(() => this.send(command), isLatest);
      this.serverOffline = false;
    } catch (err) {
      if (isLatest()) throw err;
    }
    if (isLatest()) {
      // The app shows this while they move, and the old one would look as if nothing had happened.
      const target = toTarget(command);
      if (target !== null && !motion.sawTarget) this.status.targetPercent = target;
      const arrived = this.hasArrived(motion);
      this.status = { ...this.status, moving: !arrived, error: undefined };
      if (arrived) this.endMotion();
      else {
        motion.following = true;
        void this.follow(motion, isLatest);
      }
    }
    return this.getStatus();
  }

  stop(): void {
    this.latestCommand += 1;
    this.endMotion();
  }

  private markOffline(): void {
    this.offlineSince ??= (this.options.now ?? Date.now)();
  }

  private endMotion(): void {
    this.motion?.abort.abort();
    this.motion = undefined;
  }

  private hasArrived({ action, stopped }: Motion): boolean {
    const { openPercent, targetPercent } = this.status;
    return stopped && (action === "stop" || openPercent === targetPercent);
  }

  /**
   * Checks on the blinds until they arrive. While the server pushes their changes, this is only a
   * slow safety net for lost ones.
   */
  private async follow(motion: Motion, isLatest: () => boolean): Promise<void> {
    const {
      client,
      followIntervalMs = FOLLOW_INTERVAL_MS,
      fallbackIntervalMs = FALLBACK_INTERVAL_MS,
    } = this.options;
    const { signal } = motion.abort;
    const deadline = Date.now() + FOLLOW_LIMIT_MS;
    let checkedAt = Date.now();
    let confirmedStart = false;
    while (Date.now() < deadline) {
      try {
        await delay(followIntervalMs, undefined, { signal });
      } catch {
        return;
      }
      if (!isLatest()) return;
      const isRecent = Date.now() - checkedAt < fallbackIntervalMs;
      // If no movement push has arrived yet, do one early check so no-op moves clear promptly.
      const needsEarlyCheck = !motion.sawMoving && !confirmedStart;
      if (client.isListening?.() && !needsEarlyCheck && isRecent && Date.now() < deadline) continue;
      confirmedStart = true;
      checkedAt = Date.now();
      await this.refresh();
      // A pushed change may have confirmed the arrival during the reading.
      if (signal.aborted) return;
      const { online, moving, openPercent, targetPercent } = this.status;
      if (online && moving) motion.sawMoving = true;
      const arrived = motion.action === "stop" || openPercent === targetPercent;
      if (online && !moving && arrived) break;
      this.status.moving = online && Date.now() < deadline;
    }
    this.status.moving = false;
    this.endMotion();
  }

  private async send(command: BlindsCommand): Promise<void> {
    const { client, nodeId, endpoint } = this.options;
    const invoke = () =>
      client.invoke({
        nodeId,
        endpoint,
        cluster: WINDOW_COVERING,
        name: COMMAND_NAMES[command.action],
        payload:
          command.action === "position"
            ? { liftPercent100thsValue: (100 - command.openPercent) * 100 }
            : undefined,
      });
    try {
      await invoke();
    } catch (err) {
      if (!isUnknownEndpoint(err)) throw err;
      await this.loadStructure();
      await invoke();
    }
  }

  /** On a weak link the server's own full read fails, but single attributes get through. */
  private async loadStructure(): Promise<void> {
    for (const attribute of STRUCTURE) await retry(() => this.read([attribute]));
  }

  private read(attributes: string[]): Promise<Record<string, unknown>> {
    return this.options.client.read(
      this.options.nodeId,
      attributes.map((attribute) => this.path(attribute)),
    );
  }

  private path(attribute: string): string {
    return `${this.options.endpoint}/${attribute}`;
  }
}
