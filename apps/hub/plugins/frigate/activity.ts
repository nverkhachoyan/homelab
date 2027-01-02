import type {
  ActivityInput,
  Logger,
  MobilePushRequest,
  MqttClient,
  MqttMessage,
  NotifyRequest,
} from "../../server/sdk.js";
import type { FrigateActivity, FrigateEventSummary } from "./types.js";

const MAX_RECENT_EVENTS = 50;
const MAX_SNAPSHOTS = 24;
/** How long the push about a person waits for Frigate to have a picture of them. */
const PERSON_SNAPSHOT_WAIT_MS = 2_000;

interface FrigateEventPayload {
  type?: string;
  after?: {
    id?: string;
    camera?: string;
    label?: string;
    sub_label?: string | [string, number] | null;
    has_snapshot?: boolean;
  };
}

type FrigateEventState = NonNullable<FrigateEventPayload["after"]>;

interface StoredSnapshot {
  camera: string;
  label: string;
  image: Buffer;
  version: number;
  receivedAt: string | null;
}

export function isJpeg(data: Buffer): boolean {
  return data.length > 2 && data[0] === 0xff && data[1] === 0xd8;
}

function readSubLabel({ sub_label }: FrigateEventState): string | null | undefined {
  return Array.isArray(sub_label) ? sub_label[0] : sub_label;
}

/** Such as "Someone at the front door" or "Car at the driveway". */
export function describeSighting({
  label,
  subLabel,
  camera,
}: Pick<FrigateEventSummary, "label" | "subLabel" | "camera">): string {
  const what = subLabel || (label === "person" ? "someone" : label);
  const text = `${what} at the ${camera}`.replaceAll("_", " ");
  return `${text[0].toUpperCase()}${text.slice(1)}`;
}

export interface Doorbell {
  camera: string;
  label: string;
  message: string;
}

export interface FrigateOptions {
  topicPrefix: string;
  doorbell?: Doorbell;
  mqtt: Pick<MqttClient, "subscribe">;
  log: Logger;
  notify(request: NotifyRequest): Promise<unknown>;
  pushToEligible?(request: MobilePushRequest): Promise<void>;
  recordActivity?(entry: ActivityInput): void;
  personSnapshotWaitMs?: number;
}

export class FrigateFeed {
  private events: FrigateEventSummary[] = [];
  private snapshots = new Map<string, StoredSnapshot>();
  private nextVersion = Date.now();
  /** People whose push is held back until there is a picture, by event ID. */
  private waiting = new Map<
    string,
    { summary: FrigateEventSummary; timer: ReturnType<typeof setTimeout> }
  >();

  constructor(private readonly options: FrigateOptions) {
    const { mqtt, topicPrefix } = options;
    mqtt.subscribe(`${topicPrefix}/events`, (message) => this.handleEvent(message));
    mqtt.subscribe(`${topicPrefix}/+/+/snapshot`, (message) => this.handleSnapshot(message));
  }

  getActivity(): FrigateActivity {
    return {
      events: [...this.events],
      snapshots: [...this.snapshots.values()]
        .map(({ image: _image, ...summary }) => summary)
        .sort((a, b) => b.version - a.version),
    };
  }

  getSnapshotImage(camera: string, label: string): Buffer | undefined {
    return this.snapshots.get(`${camera}/${label}`)?.image;
  }

  /** The snapshot for `label`, or else the newest one from this camera. */
  getFallbackSnapshotImage(camera: string, label?: string): Buffer | undefined {
    const exact = label ? this.getSnapshotImage(camera, label) : undefined;
    if (exact) return exact;
    let newest: StoredSnapshot | undefined;
    for (const snapshot of this.snapshots.values()) {
      if (snapshot.camera !== camera) continue;
      if (!newest || snapshot.version > newest.version) newest = snapshot;
    }
    return newest?.image;
  }

  /** Drops the pushes still being held back. */
  stop(): void {
    for (const { timer } of this.waiting.values()) clearTimeout(timer);
    this.waiting.clear();
  }

  private handleSnapshot({ topic, payload, retained }: MqttMessage): void {
    const [camera, label] = topic.split("/").slice(-3);
    const key = `${camera}/${label}`;
    if (!isJpeg(payload)) return;
    if (!this.snapshots.has(key) && this.snapshots.size >= MAX_SNAPSHOTS) return;
    if (this.snapshots.get(key)?.image.equals(payload)) return;
    this.snapshots.set(key, {
      camera,
      label,
      image: payload,
      version: this.nextVersion++,
      receivedAt: retained ? null : new Date().toISOString(),
    });
  }

  private async handleEvent({ payload }: MqttMessage): Promise<void> {
    let event: FrigateEventPayload;
    try {
      event = JSON.parse(payload.toString("utf8")) as FrigateEventPayload;
    } catch {
      this.options.log.warn("ignored an event with invalid JSON");
      return;
    }

    const after = event.after;
    if (event.type === "update" || event.type === "end") {
      if (after) this.followUp(after, event.type === "end");
      return;
    }
    if (event.type !== "new" || !after?.camera || !after.label) return;

    const summary: FrigateEventSummary = {
      id: after.id ?? crypto.randomUUID(),
      type: event.type,
      camera: after.camera,
      label: after.label,
      subLabel: readSubLabel(after),
      receivedAt: new Date().toISOString(),
      announced: false,
    };
    this.events.unshift(summary);
    this.events.length = Math.min(this.events.length, MAX_RECENT_EVENTS);

    const { doorbell } = this.options;
    const isDoorbell = after.camera === doorbell?.camera && after.label === doorbell.label;
    if (isDoorbell) {
      this.pushEvent(summary, {
        alert: "doorbell",
        title: "Front Door",
        body: doorbell.message,
        urgent: true,
      });
      summary.announced = await this.announce(doorbell.message);
    } else if (summary.label === "person") {
      this.pushPersonWhenPictured(summary, after.has_snapshot === true);
    }
    this.options.recordActivity?.({
      category: "security",
      title: isDoorbell ? "Someone rang the doorbell" : describeSighting(summary),
      detail: summary.announced ? "Doorbell announced" : undefined,
      tone: isDoorbell ? "warn" : "muted",
    });
  }

  private pushPersonWhenPictured(summary: FrigateEventSummary, pictured: boolean): void {
    const { id } = summary;
    clearTimeout(this.waiting.get(id)?.timer);
    this.waiting.delete(id);
    const waitMs = this.options.personSnapshotWaitMs ?? PERSON_SNAPSHOT_WAIT_MS;
    if (pictured || waitMs <= 0) {
      this.pushPerson(summary);
      return;
    }
    const timer = setTimeout(() => this.release(id), waitMs);
    timer.unref?.();
    this.waiting.set(id, { summary, timer });
  }

  private followUp(after: FrigateEventState, ended: boolean): void {
    const held = after.id ? this.waiting.get(after.id) : undefined;
    if (!held) return;
    // Face recognition often names someone only after they were first seen.
    held.summary.subLabel = readSubLabel(after) ?? held.summary.subLabel;
    if (ended || after.has_snapshot === true) this.release(held.summary.id);
  }

  private release(id: string): void {
    const held = this.waiting.get(id);
    if (!held) return;
    clearTimeout(held.timer);
    this.waiting.delete(id);
    this.pushPerson(held.summary);
  }

  private pushPerson(event: FrigateEventSummary): void {
    this.pushEvent(event, {
      alert: "people",
      title: event.subLabel ? `Person (${event.subLabel})` : "Person detected",
      body: `Seen on ${event.camera}`,
    });
  }

  private pushEvent(
    event: FrigateEventSummary,
    message: Omit<MobilePushRequest, "data" | "preview">,
  ): void {
    const { pushToEligible, log } = this.options;
    const { id, camera, label } = event;
    const data = { url: "/cameras", camera, label, eventId: id };
    const preview = { eventId: id, camera, label };
    pushToEligible?.({ ...message, data, preview }).catch(() => log.warn("a mobile push failed"));
  }

  private async announce(message: string): Promise<boolean> {
    try {
      await this.options.notify({ mode: "announce", message, urgent: true });
      return true;
    } catch {
      return false;
    }
  }
}
