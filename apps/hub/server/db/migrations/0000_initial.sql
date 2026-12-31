CREATE TABLE "activity_events" (
	"id" text PRIMARY KEY NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"source" text NOT NULL,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"detail" text,
	"tone" text NOT NULL,
	CONSTRAINT "activity_events_category_check" CHECK ("activity_events"."category" IN ('home', 'security', 'system', 'notify')),
	CONSTRAINT "activity_events_tone_check" CHECK ("activity_events"."tone" IN ('ok', 'warn', 'err', 'muted'))
);
--> statement-breakpoint
CREATE TABLE "auth_handoff_codes" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"device_name" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "device_push_tokens" (
	"token" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"device_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "device_push_tokens_platform_check" CHECK ("device_push_tokens"."platform" IN ('ios', 'android'))
);
--> statement-breakpoint
CREATE TABLE "kv_store" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" text PRIMARY KEY NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"mode" text NOT NULL,
	"device" text NOT NULL,
	"message" text NOT NULL,
	"urgent" boolean DEFAULT false NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"source" text NOT NULL,
	CONSTRAINT "notifications_mode_check" CHECK ("notifications"."mode" IN ('speak', 'announce')),
	CONSTRAINT "notifications_status_check" CHECK ("notifications"."status" IN ('sent', 'skipped', 'error'))
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"device_name" text,
	"expires_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_id_unique" UNIQUE("id"),
	CONSTRAINT "sessions_kind_check" CHECK ("sessions"."kind" IN ('cookie', 'bearer'))
);
--> statement-breakpoint
CREATE TABLE "solar_days" (
	"series" text NOT NULL,
	"day" text NOT NULL,
	"start_kwh" double precision NOT NULL,
	"end_kwh" double precision NOT NULL,
	"complete" boolean DEFAULT false NOT NULL,
	CONSTRAINT "solar_days_series_day_pk" PRIMARY KEY("series","day"),
	CONSTRAINT "solar_days_series_check" CHECK ("solar_days"."series" IN ('sunpower', 'enphase', 'consumption'))
);
--> statement-breakpoint
CREATE TABLE "solar_samples" (
	"sampled_at" timestamp with time zone PRIMARY KEY NOT NULL,
	"production_kw" double precision,
	"production_kwh" double precision,
	"house_meter_kw" double precision,
	"house_meter_kwh" double precision,
	"consumption_kw" double precision
);
--> statement-breakpoint
CREATE TABLE "thermostat_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"kind" text NOT NULL,
	"from_value" text NOT NULL,
	"to_value" text NOT NULL,
	"source" text,
	"current_temp_f" double precision,
	"ran_seconds" integer,
	CONSTRAINT "thermostat_events_kind_check" CHECK ("thermostat_events"."kind" IN ('mode', 'target', 'action'))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"oidc_sub" text NOT NULL,
	"email" text,
	"name" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"oidc_groups" text[] DEFAULT '{}'::text[] NOT NULL,
	"disabled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_oidc_sub_unique" UNIQUE("oidc_sub"),
	CONSTRAINT "users_role_check" CHECK ("users"."role" IN ('admin', 'member'))
);
--> statement-breakpoint
ALTER TABLE "auth_handoff_codes" ADD CONSTRAINT "auth_handoff_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_push_tokens" ADD CONSTRAINT "device_push_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_push_tokens" ADD CONSTRAINT "device_push_tokens_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_events_occurred_at_idx" ON "activity_events" USING btree ("occurred_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "activity_events_category_idx" ON "activity_events" USING btree ("category","occurred_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "auth_handoff_codes_expires_at_idx" ON "auth_handoff_codes" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "device_push_tokens_user_id_idx" ON "device_push_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "device_push_tokens_session_id_idx" ON "device_push_tokens" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "notifications_sent_at_idx" ON "notifications" USING btree ("sent_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expires_at_idx" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "solar_samples_sampled_at_idx" ON "solar_samples" USING btree ("sampled_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "thermostat_events_dedup_idx" ON "thermostat_events" USING btree ("occurred_at","kind","from_value","to_value");--> statement-breakpoint
CREATE INDEX "thermostat_events_occurred_at_idx" ON "thermostat_events" USING btree ("occurred_at" DESC NULLS LAST);