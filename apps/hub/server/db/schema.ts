import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  ActivityCategory,
  MemberPermissions,
  NotificationLogEntry,
  NotifyMode,
  SessionKind,
  Tone,
  UserPermissionOverrides,
  UserRole,
} from "../types.js";

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    oidcSub: text("oidc_sub").notNull().unique(),
    email: text("email"),
    name: text("name").notNull(),
    role: text("role").$type<UserRole>().notNull().default("member"),
    oidcGroups: text("oidc_groups").array().notNull().default(sql`'{}'::text[]`),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("users_role_check", sql`${table.role} IN ('admin', 'member')`)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").notNull().unique().defaultRandom(),
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<SessionKind>().notNull(),
    deviceName: text("device_name"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("sessions_kind_check", sql`${table.kind} IN ('cookie', 'bearer')`),
    index("sessions_user_id_idx").on(table.userId),
    index("sessions_expires_at_idx").on(table.expiresAt),
  ],
);

export const authHandoffCodes = pgTable(
  "auth_handoff_codes",
  {
    codeHash: text("code_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    deviceName: text("device_name"),
    codeChallenge: text("code_challenge"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("auth_handoff_codes_expires_at_idx").on(table.expiresAt)],
);

export const kvStore = pgTable("kv_store", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const activityEvents = pgTable(
  "activity_events",
  {
    id: text("id").primaryKey(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    source: text("source").notNull(),
    category: text("category").$type<ActivityCategory>().notNull(),
    title: text("title").notNull(),
    detail: text("detail"),
    tone: text("tone").$type<Tone>().notNull(),
  },
  (table) => [
    check(
      "activity_events_category_check",
      sql`${table.category} IN ('home', 'security', 'system', 'notify')`,
    ),
    check("activity_events_tone_check", sql`${table.tone} IN ('ok', 'warn', 'err', 'muted')`),
    index("activity_events_occurred_at_idx").on(table.occurredAt.desc().nullsFirst()),
    index("activity_events_category_idx").on(table.category, table.occurredAt.desc().nullsFirst()),
  ],
);

export const notifications = pgTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
    mode: text("mode").$type<NotifyMode>().notNull(),
    device: text("device").notNull(),
    message: text("message").notNull(),
    urgent: boolean("urgent").notNull().default(false),
    status: text("status").$type<NotificationLogEntry["status"]>().notNull(),
    reason: text("reason"),
    source: text("source").notNull(),
  },
  (table) => [
    check("notifications_mode_check", sql`${table.mode} IN ('speak', 'announce')`),
    check("notifications_status_check", sql`${table.status} IN ('sent', 'skipped', 'error')`),
    index("notifications_sent_at_idx").on(table.sentAt.desc().nullsFirst()),
  ],
);

export const thermostatEvents = pgTable(
  "thermostat_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    kind: text("kind").$type<"mode" | "target" | "action">().notNull(),
    fromValue: text("from_value").notNull(),
    toValue: text("to_value").notNull(),
    source: text("source").$type<"hub" | "external">(),
    currentTempF: doublePrecision("current_temp_f"),
    ranSeconds: integer("ran_seconds"),
  },
  (table) => [
    check("thermostat_events_kind_check", sql`${table.kind} IN ('mode', 'target', 'action')`),
    uniqueIndex("thermostat_events_dedup_idx").on(
      table.occurredAt,
      table.kind,
      table.fromValue,
      table.toValue,
    ),
    index("thermostat_events_occurred_at_idx").on(table.occurredAt.desc().nullsFirst()),
  ],
);

export const solarDays = pgTable(
  "solar_days",
  {
    series: text("series").$type<"sunpower" | "enphase" | "consumption">().notNull(),
    day: text("day").notNull(),
    startKwh: doublePrecision("start_kwh").notNull(),
    endKwh: doublePrecision("end_kwh").notNull(),
    complete: boolean("complete").notNull().default(false),
  },
  (table) => [
    primaryKey({ columns: [table.series, table.day] }),
    check(
      "solar_days_series_check",
      sql`${table.series} IN ('sunpower', 'enphase', 'consumption')`,
    ),
  ],
);

export const solarSamples = pgTable(
  "solar_samples",
  {
    sampledAt: timestamp("sampled_at", { withTimezone: true }).primaryKey(),
    productionKw: doublePrecision("production_kw"),
    productionKwh: doublePrecision("production_kwh"),
    houseMeterKw: doublePrecision("house_meter_kw"),
    houseMeterKwh: doublePrecision("house_meter_kwh"),
    consumptionKw: doublePrecision("consumption_kw"),
  },
  (table) => [index("solar_samples_sampled_at_idx").on(table.sampledAt.desc().nullsFirst())],
);

export const devicePushTokens = pgTable(
  "device_push_tokens",
  {
    token: text("token").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    platform: text("platform").$type<"ios" | "android">().notNull(),
    deviceName: text("device_name"),
    snapshotTokenHash: text("snapshot_token_hash").unique(),
    pushCapabilities: text("push_capabilities").array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("device_push_tokens_platform_check", sql`${table.platform} IN ('ios', 'android')`),
    index("device_push_tokens_user_id_idx").on(table.userId),
    index("device_push_tokens_session_id_idx").on(table.sessionId),
  ],
);

export const pluginSettings = pgTable("plugin_settings", {
  pluginId: text("plugin_id").primaryKey(),
  showOnOverview: boolean("show_on_overview").notNull().default(true),
  showCards: boolean("show_cards").notNull().default(true),
  muteAlerts: boolean("mute_alerts").notNull().default(false),
  muteVoice: boolean("mute_voice").notNull().default(false),
  muteActivity: boolean("mute_activity").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const accessRoles = pgTable(
  "access_roles",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    source: text("source").$type<"builtin" | "oidc">().notNull(),
    permissions: jsonb("permissions").$type<MemberPermissions>().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("access_roles_source_check", sql`${table.source} IN ('builtin', 'oidc')`)],
);

export const userPermissionOverrides = pgTable("user_permission_overrides", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  overrides: jsonb("overrides").$type<UserPermissionOverrides>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const userAlertPreferences = pgTable(
  "user_alert_preferences",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    alertId: text("alert_id").notNull(),
    enabled: boolean("enabled").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.alertId] })],
);

export const userAlertDismissals = pgTable(
  "user_alert_dismissals",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    alertId: text("alert_id").notNull(),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.alertId] })],
);

export const userAlertSnoozes = pgTable(
  "user_alert_snoozes",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    alertId: text("alert_id").notNull(),
    /** Empty for the whole alert, otherwise the one camera that is snoozed. */
    scope: text("scope").notNull().default(""),
    snoozedUntil: timestamp("snoozed_until", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.alertId, table.scope] }),
    index("user_alert_snoozes_snoozed_until_idx").on(table.snoozedUntil),
  ],
);

export const expoPushTickets = pgTable(
  "expo_push_tickets",
  {
    ticketId: text("ticket_id").primaryKey(),
    token: text("token").notNull(),
    platform: text("platform").$type<"ios" | "android">().notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    checkAfter: timestamp("check_after", { withTimezone: true }).notNull(),
  },
  (table) => [
    check("expo_push_tickets_platform_check", sql`${table.platform} IN ('ios', 'android')`),
    index("expo_push_tickets_check_after_idx").on(table.checkAfter),
  ],
);

export const schema = {
  users,
  sessions,
  authHandoffCodes,
  kvStore,
  activityEvents,
  notifications,
  thermostatEvents,
  solarDays,
  solarSamples,
  devicePushTokens,
  pluginSettings,
  accessRoles,
  userPermissionOverrides,
  userAlertPreferences,
  userAlertDismissals,
  userAlertSnoozes,
  expoPushTickets,
};
