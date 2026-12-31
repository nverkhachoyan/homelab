CREATE TABLE "expo_push_tickets" (
	"ticket_id" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"platform" text NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"check_after" timestamp with time zone NOT NULL,
	CONSTRAINT "expo_push_tickets_platform_check" CHECK ("expo_push_tickets"."platform" IN ('ios', 'android'))
);
--> statement-breakpoint
CREATE INDEX "expo_push_tickets_check_after_idx" ON "expo_push_tickets" USING btree ("check_after");