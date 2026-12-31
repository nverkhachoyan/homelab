import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { sql } from "drizzle-orm";
import { ActivityLog, notificationToActivity } from "./activity.js";
import { AlertDismissals } from "./alert-dismissals.js";
import { collectHubAlerts, createApp } from "./app.js";
import { createCertMonitor } from "./certs.js";
import { loadConfig } from "./config.js";
import { PostgresAuthStore } from "./db/auth-store.js";
import { createDbClient, type HubDbClient } from "./db/client.js";
import { importLegacyJsonData } from "./db/import-legacy.js";
import { PostgresKvStore } from "./db/kv-store.js";
import { pruneDatabase } from "./db/maintenance.js";
import { migrateKvHubState } from "./db/migrate-kv-state.js";
import { runMigrations } from "./db/migrations.js";
import { PostgresPushTicketStore } from "./db/push-ticket-store.js";
import { PostgresPushTokenStore } from "./db/push-token-store.js";
import { errorMessage } from "./errors.js";
import { EventBus } from "./events.js";
import { ExpoPushSink, MobilePush } from "./expo-push.js";
import { createLogger } from "./logger.js";
import { MqttConnection } from "./mqtt.js";
import { Notifier } from "./notifier.js";
import { PermissionManager, type StoredAccessPolicy } from "./permissions.js";
import { PhoneAlerts } from "./phone-alerts.js";
import { PluginHost } from "./plugin-host.js";
import { PluginSettingsManager } from "./plugin-settings.js";
import { syncPocketId } from "./pocket-id.js";
import { AlertWatcher, createPushSink } from "./push.js";
import { createFileStore, type Store } from "./store.js";
import type {
  ActivityEntry,
  MemberPermissions,
  NotificationLogEntry,
  PluginSettings,
} from "./types.js";

const PRUNE_INTERVAL_MS = 6 * 60 * 60_000;
const POCKET_ID_SYNC_INTERVAL_MS = 15 * 60_000;
const SHUTDOWN_TIMEOUT_MS = 15_000;
const log = createLogger("hub");
const dbLog = createLogger("db");
const pocketIdLog = createLogger("pocket-id");

async function main() {
  const { hub: config, plugins } = loadConfig(process.env.HUB_CONFIG ?? "hub.yaml");

  let dbClient: HubDbClient | undefined;
  let authStore: PostgresAuthStore | undefined;
  let kvStore: PostgresKvStore | undefined;
  let pruneTimer: ReturnType<typeof setInterval> | undefined;

  if (config.database) {
    dbClient = createDbClient(config.database.url);
    await runMigrations(dbClient.db);
    await importLegacyJsonData(dbClient.db, config.dataDir);
    await migrateKvHubState(dbClient.db);
    kvStore = new PostgresKvStore(dbClient.db);
    await kvStore.preload();
    authStore = new PostgresAuthStore(dbClient.db);
    const retention = config.database.retention;
    const runPrune = async () => {
      await authStore?.pruneExpired();
      if (dbClient) await pruneDatabase(dbClient.db, retention);
    };
    await runPrune().catch((err) => {
      dbLog.warn(`initial database pruning failed: ${errorMessage(err)}`);
    });
    pruneTimer = setInterval(() => {
      void runPrune().catch((err) => {
        dbLog.warn(`failed periodic database pruning: ${errorMessage(err)}`);
      });
    }, PRUNE_INTERVAL_MS);
    pruneTimer.unref?.();
  }

  const db = dbClient?.db;

  const openStore = <T>(name: string): Store<T> =>
    kvStore
      ? kvStore.forKey<T>(name)
      : createFileStore<T>(path.join(config.dataDir, `${name}.json`));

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
  const pluginSettings = new PluginSettingsManager(
    db ? undefined : openStore<Record<string, Partial<PluginSettings>>>("plugin-settings"),
    () => events.emit("invalidate", { topic: "status" }),
    db,
  );
  await pluginSettings.load();

  const recordActivityIfEnabled = (source: string, entry: Parameters<ActivityLog["record"]>[1]) => {
    if (pluginSettings.get(source).muteActivity) return;
    activity.record(source, entry);
  };

  const notifier = new Notifier({
    store: db
      ? undefined
      : createFileStore<NotificationLogEntry[]>(path.join(config.dataDir, "notifications.json")),
    db,
    push,
    onChange: () => events.emit("invalidate", { topic: "notifications" }),
    onRecord: (entry) => recordActivityIfEnabled(entry.source, notificationToActivity(entry)),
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
    notify: async (request) =>
      notifier.send({ ...request, skipSpeaker: pluginSettings.get(request.source).muteVoice }),
    pushToEligible: async (pluginId, request) => mobilePush?.pushToEligible(pluginId, request),
    recordActivity: recordActivityIfEnabled,
  });
  await host.loadAll(plugins);
  notifier.speaker = host.plugins.find(({ parts }) => parts.speaker)?.parts.speaker;

  const permissions = new PermissionManager(
    host.plugins.map(({ id }) => id),
    config.links,
    db ? undefined : openStore<StoredAccessPolicy | MemberPermissions>("role-permissions"),
    () => events.emit("invalidate", { topic: "status" }),
    config.oidc?.adminGroup,
    db,
  );
  await permissions.load();

  let pocketIdSyncTimer: ReturnType<typeof setInterval> | undefined;
  let activePocketIdSync: Promise<void> | undefined;
  const oidcWithApiKey = config.oidc?.apiKey ? config.oidc : undefined;
  const syncPocketIdGroups = oidcWithApiKey
    ? () => {
        if (!activePocketIdSync) {
          const run = (async () => {
            const result = await syncPocketId(oidcWithApiKey);
            permissions.syncOidcGroups(result.groups);
            if (authStore) {
              const updated = await authStore.syncUserGroupsByOidcSub(result.userMemberships);
              if (updated > 0) events.emit("invalidate", { topic: "status" });
            }
          })();
          activePocketIdSync = run.finally(() => {
            if (activePocketIdSync === run) activePocketIdSync = undefined;
          });
        }
        return activePocketIdSync;
      }
    : undefined;

  if (syncPocketIdGroups) {
    await syncPocketIdGroups().catch((err) => {
      pocketIdLog.warn(`initial group sync failed: ${errorMessage(err)}`);
    });
    pocketIdSyncTimer = setInterval(() => {
      void syncPocketIdGroups().catch((err) => {
        pocketIdLog.warn(`scheduled group sync failed: ${errorMessage(err)}`);
      });
    }, POCKET_ID_SYNC_INTERVAL_MS);
    pocketIdSyncTimer.unref?.();
  }

  const phoneAlerts = new PhoneAlerts(db ? undefined : openStore("phone-alerts"), db);
  const dismissals = new AlertDismissals(db ? undefined : openStore("dismissed-alerts"), { db });
  await Promise.all([phoneAlerts.load(), dismissals.load()]);

  const pushTokens = db && new PostgresPushTokenStore(db);
  const pushTicketStore = db && new PostgresPushTicketStore(db);
  const expoPushSink =
    pushTokens &&
    new ExpoPushSink(pushTokens, {
      accessToken: process.env.EXPO_ACCESS_TOKEN,
      tickets: pushTicketStore,
    });
  const mobilePush =
    expoPushSink &&
    new MobilePush({
      sink: expoPushSink,
      permissions,
      phoneAlerts,
      hubTitle: config.title,
    });

  const alertWatcher = new AlertWatcher(
    () => {
      const alerts = collectHubAlerts(host, systemAlerts, pluginSettings);
      dismissals.forgetResolved(alerts);
      return alerts;
    },
    push,
    config.title,
    {
      store: openStore<string[]>("active-alerts"),
      pushToMobile: async (alert) => mobilePush?.pushAlertToAdmins(alert),
      onTransition: ({ kind, alert }) => {
        recordActivityIfEnabled(alert.plugin, {
          category: "system",
          title: kind === "raised" ? alert.message : `Resolved: ${alert.message}`,
          tone: kind === "raised" ? "warn" : "ok",
        });
      },
    },
  );

  let shuttingDown = false;

  const app = createApp({
    config,
    host,
    notifier,
    activity,
    events,
    authStore,
    permissions,
    pluginSettings,
    syncPocketIdGroups,
    pushTokens,
    phoneAlerts,
    dismissals,
    isMqttConnected: () => mqtt?.connected ?? null,
    isShuttingDown: () => shuttingDown,
    checkReady: db
      ? async () => {
          try {
            await db.execute(sql`SELECT 1`);
            return true;
          } catch (err) {
            dbLog.warn(`readiness check failed: ${errorMessage(err)}`);
            return false;
          }
        }
      : undefined,
    systemAlerts,
    webDir: fileURLToPath(new URL("../web", import.meta.url)),
  });

  mqtt?.start();
  host.start();
  expoPushSink?.start();
  alertWatcher.start();

  const server = serve({ fetch: app.fetch, port: config.port }, ({ port }) => {
    log.info(`listening on :${port}`, { port });
  });

  let stopPromise: Promise<void> | undefined;
  const stopServices = () => {
    stopPromise ??= (async () => {
      clearInterval(pruneTimer);
      clearInterval(pocketIdSyncTimer);
      mqtt?.stop();
      await Promise.allSettled([
        alertWatcher.stop(),
        expoPushSink?.stop(),
        activePocketIdSync,
        host.stop(),
      ]);
      await Promise.allSettled([
        kvStore?.flush(),
        activity.flush(),
        notifier.flush(),
        pluginSettings.flush(),
        permissions.flush(),
        phoneAlerts.flush(),
        dismissals.flush(),
      ]);
      await dbClient?.close();
    })();
    return stopPromise;
  };

  function shutdown(signal: string) {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info(`received ${signal}, shutting down`, { signal });
    events.emit("shutdown", {});
    const forceExit = setTimeout(() => {
      log.error("forced exit after shutdown timeout");
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExit.unref();
    server.close(() => {
      void stopServices().finally(() => {
        clearTimeout(forceExit);
        process.exit(0);
      });
    });
    if ("closeIdleConnections" in server) server.closeIdleConnections();
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  log.error(`hub failed to start: ${errorMessage(err)}`);
  process.exit(1);
});
