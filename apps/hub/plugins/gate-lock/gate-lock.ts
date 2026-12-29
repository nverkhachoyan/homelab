import { errorMessage, type Logger, type MqttClient, z } from "../../server/sdk.js";
import { signCommand } from "./signing.js";
import type { CommandResult, LockAction, LockState, LockStatus } from "./types.js";

export const STATE_TOPIC = "gate-lock/state";
export const RESULT_TOPIC = "gate-lock/result";
export const COMMAND_TOPIC = "gate-lock/command";
export const BRIDGE_TOPIC = "gate-lock/bridge";

const COMMAND_LIFETIME_MS = 45_000;
/** The bridge may still be waiting for the lock's answer when a command expires. */
const ANSWER_GRACE_MS = 10_000;
const LOW_BATTERY_PERCENT = 20;

const stateSchema = z.object({
  reachable: z.boolean().nullable(),
  locked: z.boolean().nullable(),
  batteryPercent: z.number().min(0).max(100).nullable(),
  checkedAt: z.string().nullable(),
});

const resultSchema = z.object({
  id: z.string(),
  ok: z.boolean(),
  error: z.string().optional(),
  uncertain: z.boolean().optional(),
});

export class LockCommandError extends Error {
  constructor(
    message: string,
    /** The command may have worked, so the lock could be in either position. */
    readonly uncertain: boolean,
  ) {
    super(message);
  }
}

interface GateLockOptions {
  name: string;
  secret: string;
  mqtt: MqttClient;
  log: Logger;
  onChange?(): void;
  answerTimeoutMs?: number;
}

export class GateLock {
  private state: LockState = {
    reachable: null,
    locked: null,
    batteryPercent: null,
    checkedAt: null,
  };
  private bridgeOnline = false;
  private readonly pending = new Map<string, (result: CommandResult) => void>();

  constructor(private readonly options: GateLockOptions) {
    const { mqtt, log, onChange } = options;
    mqtt.subscribe(BRIDGE_TOPIC, ({ payload }) => {
      this.bridgeOnline = payload.toString("utf8") === "online";
      log.info(`bridge is ${this.bridgeOnline ? "online" : "offline"}`);
      onChange?.();
    });
    mqtt.subscribe(STATE_TOPIC, ({ payload }) => {
      const state = this.parse(stateSchema, payload);
      if (!state) return;
      this.state = state;
      onChange?.();
    });
    mqtt.subscribe(RESULT_TOPIC, ({ payload }) => {
      const result = this.parse(resultSchema, payload);
      if (result) this.pending.get(result.id)?.(result);
    });
  }

  getStatus(): LockStatus {
    return { ...this.state, name: this.options.name, bridgeOnline: this.bridgeOnline };
  }

  getAlerts(): string[] {
    const { name, batteryPercent } = this.getStatus();
    return [
      ...(this.bridgeOnline ? [] : [`${name}: the Bluetooth bridge is offline.`]),
      ...(batteryPercent !== null && batteryPercent <= LOW_BATTERY_PERCENT
        ? [`${name}: the battery is low (${batteryPercent}%).`]
        : []),
    ];
  }

  /** Resolves when the lock has confirmed the command, and otherwise rejects. */
  async run(action: LockAction): Promise<void> {
    if (!this.bridgeOnline) {
      throw new LockCommandError("The lock's Bluetooth bridge is offline", false);
    }
    const { secret, mqtt, log } = this.options;
    const id = crypto.randomUUID();
    const timeoutMs = this.options.answerTimeoutMs ?? COMMAND_LIFETIME_MS + ANSWER_GRACE_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await new Promise<CommandResult>((resolve) => {
        this.pending.set(id, resolve);
        timer = setTimeout(
          () => resolve({ id, ok: false, uncertain: true, error: "The bridge did not answer" }),
          timeoutMs,
        );
        mqtt.publish(
          COMMAND_TOPIC,
          signCommand(secret, { id, action, expiresAt: Date.now() + COMMAND_LIFETIME_MS }),
        );
      });
      if (!result.ok) {
        throw new LockCommandError(result.error ?? "The lock failed", result.uncertain ?? false);
      }
      log.info(`${action} confirmed`);
    } catch (err) {
      log.warn(`${action} failed: ${errorMessage(err)}`);
      throw err;
    } finally {
      clearTimeout(timer);
      this.pending.delete(id);
    }
  }

  private parse<Schema extends z.ZodType>(
    schema: Schema,
    payload: Buffer,
  ): z.output<Schema> | undefined {
    try {
      return schema.parse(JSON.parse(payload.toString("utf8")));
    } catch (err) {
      this.options.log.warn(`ignored an invalid message: ${errorMessage(err)}`);
      return undefined;
    }
  }
}
