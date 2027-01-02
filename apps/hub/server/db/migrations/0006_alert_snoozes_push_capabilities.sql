CREATE TABLE "user_alert_snoozes" (
	"user_id" uuid NOT NULL,
	"alert_id" text NOT NULL,
	"scope" text DEFAULT '' NOT NULL,
	"snoozed_until" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_alert_snoozes_user_id_alert_id_scope_pk" PRIMARY KEY("user_id","alert_id","scope")
);
--> statement-breakpoint
ALTER TABLE "device_push_tokens" ADD COLUMN "push_capabilities" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "user_alert_snoozes" ADD CONSTRAINT "user_alert_snoozes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "user_alert_snoozes_snoozed_until_idx" ON "user_alert_snoozes" USING btree ("snoozed_until");