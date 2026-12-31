import os from "node:os";
import mqtt, { type MqttClient as Connection } from "mqtt";
import type { HubConfig } from "./config.js";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";

const log = createLogger("mqtt");

export interface MqttMessage {
  topic: string;
  payload: Buffer;
  retained: boolean;
}

export type MessageHandler = (message: MqttMessage) => unknown;

export function topicMatches(filter: string, topic: string): boolean {
  if (!filter || !topic) return false;
  const filterParts = filter.split("/");
  const topicParts = topic.split("/");

  for (let i = 0; i < filterParts.length; i += 1) {
    const part = filterParts[i];
    if (part.includes("#") && (part !== "#" || i !== filterParts.length - 1)) return false;
    if (part.includes("+") && part !== "+") return false;
  }

  if (topic.startsWith("$") && (filterParts[0] === "+" || filterParts[0] === "#")) {
    return false;
  }

  for (let i = 0; i < filterParts.length; i += 1) {
    const part = filterParts[i];
    if (part === "#") return true;
    if (i >= topicParts.length) return false;
    if (part !== "+" && part !== topicParts[i]) return false;
  }
  return filterParts.length === topicParts.length;
}

export function resolveClientId(
  configured?: string,
  env: NodeJS.ProcessEnv = process.env,
  hostname: string = os.hostname(),
): string {
  const explicit = configured?.trim() || env.MQTT_CLIENT_ID?.trim();
  if (explicit) return explicit;
  if (env.NODE_ENV !== "production" && env.DEV_BYPASS_AUTH === "true") {
    return `homelab-hub-dev-${hostname}`;
  }
  return "homelab-hub";
}

export interface MqttClient {
  subscribe(filter: string, handler: MessageHandler): void;
  unsubscribe?(filter: string, handler: MessageHandler): void;
  publish(topic: string, payload: unknown): void;
}

export class MqttConnection implements MqttClient {
  private client?: Connection;
  connected = false;
  private subscriptions: Array<{ filter: string; handler: MessageHandler }> = [];

  constructor(private readonly settings: NonNullable<HubConfig["mqtt"]>) {}

  subscribe(filter: string, handler: MessageHandler): void {
    this.subscriptions.push({ filter, handler });
    if (this.connected) this.subscribeOnBroker(filter);
  }

  unsubscribe(filter: string, handler: MessageHandler): void {
    this.subscriptions = this.subscriptions.filter(
      (entry) => !(entry.filter === filter && entry.handler === handler),
    );
  }

  start(): void {
    this.client = mqtt.connect(this.settings.url, {
      clientId: resolveClientId(this.settings.clientId),
      username: this.settings.username,
      password: this.settings.password,
      reconnectPeriod: 5000,
      resubscribe: false,
    });

    this.client.on("connect", () => {
      this.connected = true;
      log.info(`connected to ${this.settings.url}`);
      for (const { filter } of this.subscriptions) this.subscribeOnBroker(filter);
    });

    this.client.on("close", () => {
      if (this.connected) log.warn("disconnected");
      this.connected = false;
    });

    this.client.on("error", (err) => {
      log.error(`error: ${err.message}`);
    });

    this.client.on("message", (topic, payload, packet) => {
      this.dispatch({ topic, payload, retained: Boolean(packet.retain) });
    });
  }

  publish(topic: string, payload: unknown): void {
    if (!this.client || !this.connected) {
      throw new Error("MQTT broker is not connected");
    }
    this.client.publish(topic, JSON.stringify(payload), { qos: 1 }, (err) => {
      if (err) log.warn(`publish to ${topic} failed: ${errorMessage(err)}`);
    });
  }

  stop(): void {
    this.client?.end(true);
  }

  private subscribeOnBroker(filter: string): void {
    this.client?.subscribe(filter, (err) => {
      if (err) log.error(`subscribe ${filter} error: ${err.message}`);
    });
  }

  private dispatch(message: MqttMessage): void {
    for (const { filter, handler } of this.subscriptions) {
      if (!topicMatches(filter, message.topic)) continue;
      try {
        const result = handler(message);
        if (result && typeof (result as PromiseLike<unknown>).then === "function") {
          Promise.resolve(result).catch((err: unknown) => {
            log.error(`handler error for ${message.topic}: ${errorMessage(err)}`);
          });
        }
      } catch (err) {
        log.error(`handler error for ${message.topic}: ${errorMessage(err)}`);
      }
    }
  }
}
