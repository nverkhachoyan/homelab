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

interface FrigateEventPayload {
  type?: string;
  after?: {
    id?: string;
    camera?: string;
    label?: string;
    sub_label?: string | [string, number] | null;
  };
}

interface StoredSnapshot {
  camera: string;
  label: string;
  image: Buffer;
  version: number;
  receivedAt: string | null;
}

function isJpeg(data: Buffer): boolean {
  return data.length > 2 && data[0] === 0xff && data[1] === 0xd8;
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
  snapshotUrl?(event: FrigateEventSummary): string;
  recordActivity?(entry: ActivityInput): void;
}

export class FrigateFeed {
  private events: FrigateEventSummary[] = [];
  private snapshots = new Map<string, StoredSnapshot>();
  private nextVersion = Date.now();

  constructor(private readonly options: FrigateOptions) {
    const { mqtt, topicPrefix } = options;
    mqtt.subscribe(`${topicPrefix}/events`, (message) => void this.handleEvent(message));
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
    if (event.type !== "new" || !after?.camera || !after.label) return;

    const summary: FrigateEventSummary = {
      id: after.id ?? crypto.randomUUID(),
      type: event.type,
      camera: after.camera,
      label: after.label,
      subLabel: Array.isArray(after.sub_label) ? after.sub_label[0] : after.sub_label,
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
      this.pushEvent(summary, {
        alert: "people",
        title: summary.subLabel ? `Person (${summary.subLabel})` : "Person detected",
        body: `Seen on ${summary.camera}`,
      });
    }
    this.options.recordActivity?.({
      category: "security",
      title: isDoorbell ? "Someone rang the doorbell" : describeSighting(summary),
      detail: summary.announced ? "Doorbell announced" : undefined,
      tone: isDoorbell ? "warn" : "muted",
    });
  }

  private pushEvent(event: FrigateEventSummary, message: Omit<MobilePushRequest, "data">): void {
    const { pushToEligible, snapshotUrl, log } = this.options;
    const { id, camera, label } = event;
    const data = {
      url: "/cameras",
      camera,
      label,
      eventId: id,
      ...(snapshotUrl && { snapshotUrl: snapshotUrl(event) }),
    };
    pushToEligible?.({ ...message, data }).catch(() => log.warn("a mobile push failed"));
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
