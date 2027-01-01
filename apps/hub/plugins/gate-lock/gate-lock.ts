import {
  createMemoryStore,
  errorMessage,
  type Logger,
  type MqttClient,
  type Store,
  z,
} from "../../server/sdk.js";
import { isSameSignature, signCommand, signResult, signState } from "./signing.js";
import type { CommandResult, LockAction, LockCommand, LockState, LockStatus } from "./types.js";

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

const signatureSchema = z.object({ sig: z.string().catch("") });

export class LockCommandError extends Error {
  constructor(
    message: string,
    /** The command may have worked, so the lock could be in either position. */
    readonly uncertain: boolean,
  ) {
    super(message);
  }
}

export interface CommandHistory {
  unconfirmed: LockCommand | null;
  lastUnlock: LockCommand | null;
  /** Sent, but not answered yet, by id. */
  sent?: Record<string, LockCommand>;
}

interface GateLockOptions {
  name: string;
  secret: string;
  mqtt: MqttClient;
  log: Logger;
  /** Keeps what the hub knows about past commands, which a restart must not forget. */
  store?: Store<CommandHistory>;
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
  /** When the lock was last read, as far as the hub knows. In milliseconds since 1970. */
  private lastReadAt = 0;
  private bridgeOnline = false;
  private readonly pending = new Map<string, (result: CommandResult) => void>();
  private readonly running: LockAction[] = [];
  private readonly store: Store<CommandHistory>;
  private history: CommandHistory;
  /** A command that the hub stopped waiting for because it was restarted. */
  readonly interrupted: LockCommand | null;

  constructor(private readonly options: GateLockOptions) {
    const { mqtt, log, onChange, store = createMemoryStore() } = options;
    this.store = store;
    this.history = { unconfirmed: null, lastUnlock: null, ...store.read() };
    this.interrupted = this.findInterrupted();
    if (this.interrupted) this.remember({ unconfirmed: this.interrupted, sent: {} });
    mqtt.subscribe(BRIDGE_TOPIC, ({ payload }) => {
      this.bridgeOnline = payload.toString("utf8") === "online";
      log.info(`bridge is ${this.bridgeOnline ? "online" : "offline"}`);
      onChange?.();
    });
    mqtt.subscribe(STATE_TOPIC, ({ payload }) => {
      const state = this.parse(stateSchema, signState, payload);
      if (!state) return;
      if (this.isOutdated(state)) {
        log.warn("ignored a reading that is older than the last one");
        return;
      }
      this.state = state;
      if (this.settlesUnconfirmed(state)) this.remember({ unconfirmed: null });
      onChange?.();
    });
    mqtt.subscribe(RESULT_TOPIC, ({ payload }) => {
      const result = this.parse(resultSchema, signResult, payload);
      if (result) this.pending.get(result.id)?.(result);
    });
  }

  getStatus(): LockStatus {
    const { unconfirmed, lastUnlock } = this.history;
    return {
      ...this.state,
      // The last reading is from before the unconfirmed command.
      locked: unconfirmed ? null : this.state.locked,
      name: this.options.name,
      bridgeOnline: this.bridgeOnline,
      running: this.running.find((action) => action !== "refresh") ?? this.running[0] ?? null,
      unconfirmed,
      lastUnlock,
    };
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
  async run(action: LockAction, by: string | null = null): Promise<void> {
    if (!this.bridgeOnline) {
      throw new LockCommandError("The lock's Bluetooth bridge is offline", false);
    }
    const { secret, mqtt, log } = this.options;
    const id = crypto.randomUUID();
    const timeoutMs = this.options.answerTimeoutMs ?? COMMAND_LIFETIME_MS + ANSWER_GRACE_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    this.running.push(action);
    this.options.onChange?.();
    try {
      const result = await new Promise<CommandResult>((resolve) => {
        this.pending.set(id, resolve);
        timer = setTimeout(
          () => resolve({ id, ok: false, uncertain: true, error: "The bridge did not answer" }),
          timeoutMs,
        );
        // Remembered before it is sent, so that a restart does not make the hub forget it.
        if (action !== "refresh") {
          const at = new Date().toISOString();
          this.remember({ sent: { ...this.history.sent, [id]: { action, by, at } } });
        }
        mqtt.publish(
          COMMAND_TOPIC,
          signCommand(secret, { id, action, expiresAt: Date.now() + COMMAND_LIFETIME_MS }),
        );
      });
      if (!result.ok) {
        throw new LockCommandError(result.error ?? "The lock failed", result.uncertain ?? false);
      }
      log.info(`${action} confirmed`);
      if (action !== "refresh") {
        const command = { action, by, at: new Date().toISOString() };
        this.remember({
          unconfirmed: null,
          ...(action === "unlock" && { lastUnlock: command }),
        });
      }
    } catch (err) {
      log.warn(`${action} failed: ${errorMessage(err)}`);
      if (action !== "refresh" && err instanceof LockCommandError && err.uncertain) {
        this.remember({ unconfirmed: { action, by, at: new Date().toISOString() } });
      }
      throw err;
    } finally {
      clearTimeout(timer);
      this.pending.delete(id);
      this.forgetSent(id);
      this.running.splice(this.running.indexOf(action), 1);
      this.options.onChange?.();
    }
  }

  private remember(changes: Partial<CommandHistory>): void {
    this.history = { ...this.history, ...changes };
    this.store.write(this.history);
  }

  private forgetSent(id: string): void {
    if (!this.history.sent?.[id]) return;
    const { [id]: _, ...sent } = this.history.sent;
    this.remember({ sent });
  }

  private findInterrupted(): LockCommand | null {
    const commands = Object.values(this.history.sent ?? {});
    const command = commands.find(({ action }) => action === "unlock") ?? commands.at(-1);
    if (!command) return null;
    // Until then the lock may still act on it, so an earlier reading settles nothing.
    const end = Date.parse(command.at) + COMMAND_LIFETIME_MS + ANSWER_GRACE_MS;
    return { ...command, at: new Date(end).toISOString() };
  }

  /** Only a reading taken after the command says what became of it. */
  private settlesUnconfirmed({ locked, checkedAt }: LockState): boolean {
    const { unconfirmed } = this.history;
    if (!unconfirmed || locked === null || checkedAt === null) return false;
    return Date.parse(checkedAt) > Date.parse(unconfirmed.at);
  }

  /** An old message keeps its valid signature, so it could be sent again to hide a newer reading. */
  private isOutdated({ checkedAt }: LockState): boolean {
    if (checkedAt === null) return false;
    const readAt = Date.parse(checkedAt);
    if (readAt < this.lastReadAt) return true;
    // A bridge whose clock was ahead must not have its next readings refused.
    this.lastReadAt = Math.max(this.lastReadAt, Math.min(readAt, Date.now()));
    return false;
  }

  /** Returns only what the bridge has signed. */
  private parse<Schema extends z.ZodType>(
    schema: Schema,
    sign: (secret: string, report: z.output<Schema>) => string,
    payload: Buffer,
  ): z.output<Schema> | undefined {
    try {
      const message: unknown = JSON.parse(payload.toString("utf8"));
      const report = schema.parse(message);
      const { sig } = signatureSchema.parse(message);
      if (!isSameSignature(sign(this.options.secret, report), sig)) {
        throw new Error("the signature is missing or wrong");
      }
      return report;
    } catch (err) {
      this.options.log.warn(`ignored an invalid message: ${errorMessage(err)}`);
      return undefined;
    }
  }
}
