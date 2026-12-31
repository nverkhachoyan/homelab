import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { ActivityLog, notificationToActivity } from "./activity.js";
import { AlertDismissals } from "./alert-dismissals.js";
import { collectHubAlerts, createApp } from "./app.js";
import { createCertMonitor } from "./certs.js";
import { loadConfig } from "./config.js";
import { PostgresAuthStore } from "./db/auth-store.js";
import { createDbPool, type DbPool } from "./db/client.js";
import { importLegacyJsonData } from "./db/import-legacy.js";
import { PostgresKvStore } from "./db/kv-store.js";
import { runMigrations } from "./db/migrations.js";
import { PostgresPushTokenStore } from "./db/push-token-store.js";
import { EventBus } from "./events.js";
import { ExpoPushSink, MobilePush } from "./expo-push.js";
import { MqttConnection } from "./mqtt.js";
import { Notifier } from "./notifier.js";
import { PermissionManager } from "./permissions.js";
import { PhoneAlerts } from "./phone-alerts.js";
import { PluginHost } from "./plugin-host.js";
import { AlertWatcher, createPushSink } from "./push.js";
import { createFileStore, type Store } from "./store.js";
import type { ActivityEntry, MemberPermissions, NotificationLogEntry } from "./types.js";

const PRUNE_INTERVAL_MS = 6 * 60 * 60_000;

const { hub: config, plugins } = loadConfig(process.env.HUB_CONFIG ?? "hub.yaml");

let db: DbPool | undefined;
let authStore: PostgresAuthStore | undefined;
let kvStore: PostgresKvStore | undefined;
let pruneTimer: ReturnType<typeof setInterval> | undefined;

if (config.database) {
  db = createDbPool(config.database.url);
  await runMigrations(db);
  await importLegacyJsonData(db, config.dataDir);
  kvStore = new PostgresKvStore(db);
  await kvStore.preload();
  authStore = new PostgresAuthStore(db);
  await authStore.pruneExpired();
  pruneTimer = setInterval(() => {
    void authStore?.pruneExpired().catch((err) => {
      console.warn("[db] failed pruning expired auth rows:", err);
    });
  }, PRUNE_INTERVAL_MS);
  pruneTimer.unref?.();
}

const openStore = <T>(name: string): Store<T> =>
  kvStore ? kvStore.forKey<T>(name) : createFileStore<T>(path.join(config.dataDir, `${name}.json`));

const mqtt = config.mqtt ? new MqttConnection(config.mqtt) : null;
const events = new EventBus();
const push = config.push ? createPushSink(config.push) : undefined;
const activity = new ActivityLog({
  store: db
    ? undefined
    : createFileStore<ActivityEntry[]>(path.join(config.dataDir, "activity.json")),
  db,
  onChange: () => events.emit("invalidate", { topic: "activity" }),
});
const notifier = new Notifier({
  store: db
    ? undefined
    : createFileStore<NotificationLogEntry[]>(path.join(config.dataDir, "notifications.json")),
  db,
  push,
  onChange: () => events.emit("invalidate", { topic: "notifications" }),
  onRecord: (entry) => activity.record(entry.source, notificationToActivity(entry)),
});
await activity.load();
await notifier.load();
activity.seedFromNotifications(notifier.getLog());
const checkCerts = createCertMonitor();
const systemAlerts = () => checkCerts().map((message) => ({ plugin: "system", message }));

const host: PluginHost = new PluginHost({
  events,
  mqtt,
  store: openStore,
  db,
  notify: (request) => notifier.send(request),
  pushToEligible: async (pluginId, request) => mobilePush?.pushToEligible(pluginId, request),
  recordActivity: (source, entry) => activity.record(source, entry),
});
await host.loadAll(plugins);
notifier.speaker = host.plugins.find(({ parts }) => parts.speaker)?.parts.speaker;

const permissions = new PermissionManager(
  host.plugins.map(({ id }) => id),
  config.links,
  openStore<MemberPermissions>("role-permissions"),
  () => events.emit("invalidate", { topic: "status" }),
);

const phoneAlerts = new PhoneAlerts(openStore("phone-alerts"));
const dismissals = new AlertDismissals(openStore("dismissed-alerts"));

const pushTokens = db && new PostgresPushTokenStore(db);
const mobilePush =
  pushTokens &&
  new MobilePush({
    sink: new ExpoPushSink(pushTokens, { accessToken: process.env.EXPO_ACCESS_TOKEN }),
    permissions,
    phoneAlerts,
    hubTitle: config.title,
  });

const alertWatcher = new AlertWatcher(
  () => {
    const alerts = collectHubAlerts(host, systemAlerts);
    dismissals.forgetResolved(alerts);
    return alerts;
  },
  push,
  config.title,
  {
    store: openStore<string[]>("active-alerts"),
    pushToMobile: async (alert) => mobilePush?.pushAlertToAdmins(alert),
    onTransition: ({ kind, alert }) => {
      activity.record(alert.plugin, {
        category: "system",
        title: kind === "raised" ? alert.message : `Resolved: ${alert.message}`,
        tone: kind === "raised" ? "warn" : "ok",
      });
    },
  },
);

const SHUTDOWN_TIMEOUT_MS = 10_000;
let shuttingDown = false;

const app = createApp({
  config,
  host,
  notifier,
  activity,
  events,
  authStore,
  permissions,
  pushTokens,
  phoneAlerts,
  dismissals,
  isMqttConnected: () => mqtt?.connected ?? null,
  isShuttingDown: () => shuttingDown,
  systemAlerts,
  webDir: fileURLToPath(new URL("../web", import.meta.url)),
});

mqtt?.start();
host.start();
alertWatcher?.start();

const server = serve({ fetch: app.fetch, port: config.port }, ({ port }) => {
  console.log(`[hub] listening on :${port}`);
});

function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[hub] received ${signal}, shutting down`);
  events.emit("shutdown", {});
  const stopServices = async () => {
    clearInterval(pruneTimer);
    alertWatcher?.stop();
    host.stop();
    mqtt?.stop();
    await Promise.allSettled([kvStore?.flush(), activity.flush(), notifier.flush()]);
    await db?.close();
  };
  const forceExit = setTimeout(() => {
    console.error("[hub] forced exit after shutdown timeout");
    void stopServices().finally(() => process.exit(1));
  }, SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();
  server.close(() => {
    clearTimeout(forceExit);
    void stopServices().finally(() => process.exit(0));
  });
  if ("closeIdleConnections" in server) server.closeIdleConnections();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
