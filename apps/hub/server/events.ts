import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";

const log = createLogger("events");

export interface HubEvents {
  "hvac-started": { action: "heating" | "cooling" };
  "hvac-stopped": { action: "heating" | "cooling" };
  /** Something on a dashboard topic changed, so open pages should fetch it again. */
  invalidate: { topic: string };
  /** The hub is stopping, so long-lived connections should end. */
  shutdown: Record<string, never>;
}

export type EventListener<Name extends keyof HubEvents> = (event: HubEvents[Name]) => unknown;

export class EventBus {
  private listeners = new Map<keyof HubEvents, Array<(event: never) => unknown>>();

  on<Name extends keyof HubEvents>(name: Name, listener: EventListener<Name>): void {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
  }

  off<Name extends keyof HubEvents>(name: Name, listener: EventListener<Name>): void {
    const remaining = (this.listeners.get(name) ?? []).filter((other) => other !== listener);
    if (remaining.length > 0) this.listeners.set(name, remaining);
    else this.listeners.delete(name);
  }

  emit<Name extends keyof HubEvents>(name: Name, event: HubEvents[Name]): void {
    for (const listener of this.listeners.get(name) ?? []) {
      Promise.resolve()
        .then(() => (listener as EventListener<Name>)(event))
        .catch((err: unknown) => log.error(`a ${name} listener failed: ${errorMessage(err)}`));
    }
  }
}
