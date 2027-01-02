import type { Hono } from "hono";
import type { z } from "zod";
import type { HubDb } from "./db/client.js";
import type { EventBus } from "./events.js";
import type { Logger } from "./logger.js";
import type { McpTool } from "./mcp/rpc.js";
import type { MqttClient } from "./mqtt.js";
import type { Store } from "./store.js";
import type {
  ActivityInput,
  HubAlert,
  MobilePushRequest,
  NotifyMode,
  NotifyRequest,
  NotifyResponse,
  PhoneAlert,
  PushPreviewImage,
  PushPreviewRef,
  StatusPill,
} from "./types.js";

export interface PluginContext<Settings> {
  settings: Settings;
  log: Logger;
  events: EventBus;
  mqtt: MqttClient;
  store<T>(name: string): Store<T>;
  db?: HubDb;
  every(intervalMs: number, task: () => unknown): void;
  notify(request: NotifyRequest): Promise<NotifyResponse>;
  /** Sends to the phones of users who may view this plugin and want to know. Never rejects. */
  pushToEligible(request: MobilePushRequest): Promise<void>;
  recordActivity(entry: ActivityInput): void;
  /** Tells open dashboard pages to refresh this plugin's data. */
  invalidate(): void;
}

export interface Speaker {
  defaultDevice: string;
  speak(mode: NotifyMode, message: string, device: string): Promise<void>;
}

export interface PluginParts {
  routes?(app: Hono): void;
  /** Paths below the plugin's own whose POST changes nothing, so viewing access is enough. */
  readOnlyPosts?: RegExp[];
  /** Like `readOnlyPosts`, but only for signed-in people. API tokens still need control. */
  viewerPosts?: RegExp[];
  alerts?(): Array<string | Omit<HubAlert, "plugin">>;
  /** What this plugin sends with `pushToEligible`. */
  phoneAlerts?: PhoneAlert[];
  /** The image for a push's `preview`, or null if there is none. Access is already checked. */
  pushPreview?(ref: PushPreviewRef, signal?: AbortSignal): Promise<PushPreviewImage | null>;
  /** True when this plugin speaks or announces through `notify`. */
  announces?: boolean;
  pill?(): StatusPill;
  speaker?: Speaker;
  tools?: McpTool[];
  stop?(): void | Promise<void>;
}

export interface Plugin<Schema extends z.ZodType = z.ZodType> {
  settings: Schema;
  setup(context: PluginContext<z.output<Schema>>): PluginParts | Promise<PluginParts>;
}

export function definePlugin<Schema extends z.ZodType>(plugin: Plugin<Schema>): Plugin<Schema> {
  return plugin;
}
