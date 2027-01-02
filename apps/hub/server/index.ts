import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { sql } from "drizzle-orm";
import { ActivityLog, notificationToActivity, recordActivityIfEnabled } from "./activity.js";
import { AlertDismissals } from "./alert-dismissals.js";
import { AlertSnoozes } from "./alert-snoozes.js";
import { createApp } from "./app.js";
import { serverBindHostname } from "./auth.js";
import { createCertMonitor, resolveDeviceCertsFile } from "./certs.js";
import { loadConfig } from "./config.js";
import { PostgresAuthStore } from "./db/auth-store.js";
import { createDbClient, withStartupLock } from "./db/client.js";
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
import { PermissionManager } from "./permissions.js";
import { PhoneAlerts } from "./phone-alerts.js";
import { PluginHost } from "./plugin-host.js";
import { PluginSettingsManager } from "./plugin-settings.js";
import { syncPocketId } from "./pocket-id.js";
import { AlertWatcher } from "./push.js";
import { derivePushPreviewKey } from "./push-preview-token.js";
import { collectHubAlerts } from "./routes/status.js";
import { createShutdownHandler } from "./shutdown.js";
import type { Store } from "./store.js";

const PRUNE_INTERVAL_MS = 6 * 60 * 60_000;
const POCKET_ID_SYNC_INTERVAL_MS = 15 * 60_000;
const log = createLogger("hub");
const dbLog = createLogger("db");
const pocketIdLog = createLogger("pocket-id");

async function main() {
  const { hub: config, plugins } = loadConfig(process.env.HUB_CONFIG ?? "hub.yaml");

  await withStartupLock(config.database.url, async (startupDb) => {
    await runMigrations(startupDb);
    await migrateKvHubState(startupDb);
  });
  const dbClient = createDbClient(config.database.url);
  const { db } = dbClient;
  const kvStore = new PostgresKvStore(db);
  await kvStore.preload();
  const authStore = new PostgresAuthStore(db);
  const runPrune = async () => {
    await authStore.pruneExpired();
    await pruneDatabase(db, config.database.retention);
  };
  await runPrune().catch((err) => {
    dbLog.warn(`initial database pruning failed: ${errorMessage(err)}`);
  });
  const pruneTimer = setInterval(() => {
    void runPrune().catch((err) => {
      dbLog.warn(`failed periodic database pruning: ${errorMessage(err)}`);
    });
  }, PRUNE_INTERVAL_MS);
  pruneTimer.unref?.();

  const openStore = <T>(name: string): Store<T> => kvStore.forKey<T>(name);

  const mqtt = config.mqtt ? new MqttConnection(config.mqtt) : null;
  const events = new EventBus();
  const activity = new ActivityLog({
    db,
    onChange: () => events.emit("invalidate", { topic: "activity" }),
  });
  const pluginSettings = new PluginSettingsManager(
    () => events.emit("invalidate", { topic: "status" }),
    db,
  );
  await pluginSettings.load();

  const recordActivity = (source: string, entry: Parameters<ActivityLog["record"]>[1]) => {
    recordActivityIfEnabled(activity, pluginSettings, source, entry);
  };

  const notifier = new Notifier({
    db,
    onChange: () => events.emit("invalidate", { topic: "notifications" }),
    onRecord: (entry) => recordActivity(entry.source, notificationToActivity(entry)),
  });
  await activity.load();
  await notifier.load();
  activity.seedFromNotifications(notifier.getLog());
  const checkCerts = createCertMonitor(resolveDeviceCertsFile());
  const systemAlerts = () => checkCerts().map((message) => ({ plugin: "system", message }));

  const host: PluginHost = new PluginHost({
    events,
    mqtt,
    store: openStore,
    db,
    notify: async (request) =>
      notifier.send({ ...request, skipSpeaker: pluginSettings.get(request.source).muteVoice }),
    pushToEligible: async (pluginId, request) => mobilePush?.pushToEligible(pluginId, request),
    recordActivity,
  });
  await host.loadAll(plugins);
  notifier.speaker = host.plugins.find(({ parts }) => parts.speaker)?.parts.speaker;

  const permissions = new PermissionManager(
    host.plugins.map(({ id }) => id),
    config.links,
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
            if (!result.complete) {
              pocketIdLog.warn("Pocket ID user list was truncated; skipping missing-user disable");
            }
            const updated = await authStore.syncUserGroupsByOidcSub(result.userMemberships, {
              disableMissing: result.complete,
              missingCreatedBefore: result.fetchedAt,
            });
            if (updated > 0) events.emit("invalidate", { topic: "status" });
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

  const phoneAlerts = new PhoneAlerts(db);
  const dismissals = new AlertDismissals({ db });
  const alertSnoozes = new AlertSnoozes({ db });
  await Promise.all([phoneAlerts.load(), dismissals.load(), alertSnoozes.load()]);

  const pushTokens = new PostgresPushTokenStore(db);
  const pushTicketStore = new PostgresPushTicketStore(db);
  // One key both signs the preview links in pushes and verifies them.
  const pushPreviewKey = config.oidc ? derivePushPreviewKey(config.oidc.clientSecret) : undefined;
  const expoPushSink = new ExpoPushSink(pushTokens, {
    accessToken: process.env.EXPO_ACCESS_TOKEN,
    tickets: pushTicketStore,
    publicUrl: config.oidc?.publicUrl,
    pushPreviewKey,
  });
  const mobilePush = new MobilePush({
    sink: expoPushSink,
    permissions,
    phoneAlerts,
    alertSnoozes,
    configuredPlugins: host.plugins.map(({ id }) => id),
    hubTitle: config.title,
  });

  const alertWatcher = new AlertWatcher(
    () => {
      const alerts = collectHubAlerts(host, systemAlerts, pluginSettings);
      dismissals.forgetResolved(alerts);
      return alerts;
    },
    {
      store: openStore<string[]>("active-alerts"),
      pushToMobile: async (alert) => mobilePush.pushAlertToAdmins(alert),
      onTransition: ({ kind, alert }) => {
        recordActivity(alert.plugin, {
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
    pushPreviewKey,
    phoneAlerts,
    dismissals,
    alertSnoozes,
    isMqttConnected: () => mqtt?.connected ?? null,
    isShuttingDown: () => shuttingDown,
    checkReady: async () => {
      try {
        await db.execute(sql`SELECT 1`);
        return true;
      } catch (err) {
        dbLog.warn(`readiness check failed: ${errorMessage(err)}`);
        return false;
      }
    },
    systemAlerts,
    webDir: fileURLToPath(new URL("../web", import.meta.url)),
  });

  mqtt?.start();
  host.start();
  expoPushSink.start();
  alertWatcher.start();

  const hostname = serverBindHostname();
  const server = serve(
    { fetch: app.fetch, port: config.port, ...(hostname ? { hostname } : {}) },
    ({ port }) => {
      log.info(`listening on ${hostname ?? ""}:${port}`, {
        port,
        ...(hostname ? { hostname } : {}),
      });
    },
  );

  const shutdown = createShutdownHandler({
    server,
    log,
    onStart: () => {
      shuttingDown = true;
      events.emit("shutdown", {});
    },
    stopServices: async () => {
      clearInterval(pruneTimer);
      clearInterval(pocketIdSyncTimer);
      mqtt?.stop();
      await Promise.allSettled([
        alertWatcher.stop(),
        expoPushSink.stop(),
        activePocketIdSync,
        host.stop(),
      ]);
      await Promise.allSettled([
        kvStore.flush(),
        activity.flush(),
        notifier.flush(),
        pluginSettings.flush(),
        permissions.flush(),
        phoneAlerts.flush(),
        dismissals.flush(),
        alertSnoozes.flush(),
      ]);
      await dbClient.close();
    },
    exit: (code) => process.exit(code),
  });

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  log.error(`hub failed to start: ${errorMessage(err)}`);
  process.exit(1);
});
