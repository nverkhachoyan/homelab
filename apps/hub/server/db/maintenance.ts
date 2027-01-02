import { lt, lte } from "drizzle-orm";
import { DEFAULT_RETENTION, type RetentionConfig } from "../config.js";
import { createLogger } from "../logger.js";
import type { HubDb } from "./client.js";
import {
  activityEvents,
  notifications,
  solarSamples,
  thermostatEvents,
  userAlertSnoozes,
} from "./schema.js";

const DAY_MS = 24 * 60 * 60_000;
const log = createLogger("db-maintenance");

export interface PruneResult {
  activityEvents: number;
  notifications: number;
  thermostatEvents: number;
  solarSamples: number;
  alertSnoozes: number;
}

export async function pruneDatabase(
  db: HubDb,
  retention: RetentionConfig = DEFAULT_RETENTION,
  now: Date = new Date(),
): Promise<PruneResult> {
  const cutoff = (days: number) => new Date(now.getTime() - days * DAY_MS);

  const [activityRows, notificationRows, thermostatRows, solarSampleRows, snoozeRows] =
    await Promise.all([
      db
        .delete(activityEvents)
        .where(lt(activityEvents.occurredAt, cutoff(retention.activityDays)))
        .returning({ id: activityEvents.id }),
      db
        .delete(notifications)
        .where(lt(notifications.sentAt, cutoff(retention.notificationsDays)))
        .returning({ id: notifications.id }),
      db
        .delete(thermostatEvents)
        .where(lt(thermostatEvents.occurredAt, cutoff(retention.thermostatEventsDays)))
        .returning({ id: thermostatEvents.id }),
      db
        .delete(solarSamples)
        .where(lt(solarSamples.sampledAt, cutoff(retention.solarSamplesDays)))
        .returning({ sampledAt: solarSamples.sampledAt }),
      // A snooze has no retention: it is of no use once it has run out.
      db
        .delete(userAlertSnoozes)
        .where(lte(userAlertSnoozes.snoozedUntil, now))
        .returning({ alertId: userAlertSnoozes.alertId }),
    ]);

  const result: PruneResult = {
    activityEvents: activityRows.length,
    notifications: notificationRows.length,
    thermostatEvents: thermostatRows.length,
    solarSamples: solarSampleRows.length,
    alertSnoozes: snoozeRows.length,
  };

  const total = Object.values(result).reduce((sum, count) => sum + count, 0);
  if (total > 0) {
    log.info(
      `pruned history rows: activity=${result.activityEvents}, notifications=${result.notifications}, thermostat=${result.thermostatEvents}, solarSamples=${result.solarSamples}, alertSnoozes=${result.alertSnoozes}`,
    );
  }

  return result;
}
