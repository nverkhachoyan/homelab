import {
  desc,
  errorMessage,
  type HubDb,
  type Logger,
  type Store,
  thermostatEvents,
} from "../../server/sdk.js";
import type {
  HvacAction,
  HvacMode,
  ThermostatControlRequest,
  ThermostatEvent,
  ThermostatStatus,
} from "./types.js";

const MAX_MEMORY_EVENTS = 500;
const MAX_DB_QUERY_LIMIT = 1000;
const HUB_REQUEST_WINDOW_MS = 30_000;

export type ThermostatState = Pick<
  ThermostatStatus,
  "mode" | "targetTempF" | "action" | "currentTempF"
>;

export interface HubRequest extends ThermostatControlRequest {
  sentAtMs: number;
}

function rowToEvent(row: typeof thermostatEvents.$inferSelect): ThermostatEvent {
  const at =
    row.occurredAt instanceof Date
      ? row.occurredAt.toISOString()
      : new Date(row.occurredAt).toISOString();
  if (row.kind === "mode") {
    return {
      at,
      kind: "mode",
      from: row.fromValue as HvacMode,
      to: row.toValue as HvacMode,
      source: row.source ?? "external",
    };
  }
  if (row.kind === "target") {
    return {
      at,
      kind: "target",
      from: Number(row.fromValue),
      to: Number(row.toValue),
      source: row.source ?? "external",
    };
  }
  return {
    at,
    kind: "action",
    from: row.fromValue as HvacAction,
    to: row.toValue as HvacAction,
    currentTempF: row.currentTempF,
    ranSeconds: row.ranSeconds,
  };
}

function isFromHub(
  request: HubRequest | undefined,
  setting: "mode" | "targetTempF",
  value: string | number,
  nowMs: number,
): boolean {
  if (!request || nowMs - request.sentAtMs > HUB_REQUEST_WINDOW_MS) return false;
  // The thermostat keeps a separate target per mode, so a mode change also moves the target.
  if (request[setting] === undefined) return request.mode !== undefined;
  return request[setting] === value;
}

function runSeconds(
  events: ThermostatEvent[],
  action: ThermostatState["action"],
  nowMs: number,
): number | null {
  const start = events.findLast((event) => event.kind === "action");
  if (start?.kind !== "action" || start.to !== action) return null;
  return Math.round((nowMs - Date.parse(start.at)) / 1000);
}

export function detectEvents(
  previous: ThermostatState,
  next: ThermostatState,
  history: ThermostatEvent[],
  request: HubRequest | undefined,
  nowMs: number,
): ThermostatEvent[] {
  const at = new Date(nowMs).toISOString();
  const source = (setting: "mode" | "targetTempF", value: string | number) =>
    isFromHub(request, setting, value, nowMs) ? "hub" : "external";
  const events: ThermostatEvent[] = [];

  if (previous.mode !== next.mode) {
    events.push({
      at,
      kind: "mode",
      from: previous.mode,
      to: next.mode,
      source: source("mode", next.mode),
    });
  }
  if (
    previous.targetTempF !== null &&
    next.targetTempF !== null &&
    previous.targetTempF !== next.targetTempF
  ) {
    events.push({
      at,
      kind: "target",
      from: previous.targetTempF,
      to: next.targetTempF,
      source: source("targetTempF", next.targetTempF),
    });
  }
  if (previous.action !== next.action) {
    events.push({
      at,
      kind: "action",
      from: previous.action,
      to: next.action,
      currentTempF: next.currentTempF,
      ranSeconds: previous.action === "idle" ? null : runSeconds(history, previous.action, nowMs),
    });
  }
  return events;
}

export class ThermostatHistory {
  private events: ThermostatEvent[];
  private request?: HubRequest;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly store: Store<ThermostatEvent[]>,
    private readonly log: Logger,
    private readonly onEvent?: (event: ThermostatEvent) => void,
    private readonly db?: HubDb,
  ) {
    this.events = db ? [] : (store.read() ?? []);
  }

  /** Preloads the latest events from Postgres (chronological order in memory). */
  async load(): Promise<void> {
    if (!this.db) return;
    const rows = await this.db
      .select()
      .from(thermostatEvents)
      .orderBy(desc(thermostatEvents.occurredAt))
      .limit(MAX_MEMORY_EVENTS);
    this.events = rows.map(rowToEvent).reverse();
  }

  list(limit: number): ThermostatEvent[] {
    return this.events.slice(-limit).reverse();
  }

  async query(limit: number): Promise<ThermostatEvent[]> {
    if (!this.db) return this.list(limit);
    await this.flush();
    const clamped = Math.max(1, Math.min(MAX_DB_QUERY_LIMIT, limit));
    const rows = await this.db
      .select()
      .from(thermostatEvents)
      .orderBy(desc(thermostatEvents.occurredAt))
      .limit(clamped);
    return rows.map(rowToEvent);
  }

  async flush(): Promise<void> {
    await this.writeChain;
  }

  noteHubRequest(request: ThermostatControlRequest): void {
    this.request = { ...request, sentAtMs: Date.now() };
  }

  record(previous: ThermostatState, next: ThermostatState): void {
    const added = detectEvents(previous, next, this.events, this.request, Date.now());
    if (added.length === 0) return;
    for (const event of added) {
      const source = event.kind === "action" ? "" : ` (${event.source})`;
      this.log.info(`${event.kind} ${event.from} -> ${event.to}${source}`);
      this.onEvent?.(event);
    }
    this.events = [...this.events, ...added].slice(-MAX_MEMORY_EVENTS);
    if (this.db) {
      const db = this.db;
      this.writeChain = this.writeChain
        .then(async () => {
          for (const event of added) {
            await db
              .insert(thermostatEvents)
              .values({
                occurredAt: new Date(event.at),
                kind: event.kind,
                fromValue: String(event.from),
                toValue: String(event.to),
                source: event.kind === "action" ? null : event.source,
                currentTempF: event.kind === "action" ? event.currentTempF : null,
                ranSeconds: event.kind === "action" ? event.ranSeconds : null,
              })
              .onConflictDoNothing({
                target: [
                  thermostatEvents.occurredAt,
                  thermostatEvents.kind,
                  thermostatEvents.fromValue,
                  thermostatEvents.toValue,
                ],
              });
          }
        })
        .catch((err) => {
          this.log.warn(`could not persist thermostat history: ${errorMessage(err)}`);
        });
    } else {
      this.store.write(this.events);
    }
  }
}
