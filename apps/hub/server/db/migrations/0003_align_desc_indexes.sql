DROP INDEX IF EXISTS "activity_events_occurred_at_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "activity_events_category_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "notifications_sent_at_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "solar_samples_sampled_at_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "thermostat_events_occurred_at_idx";--> statement-breakpoint
CREATE INDEX "activity_events_occurred_at_idx" ON "activity_events" USING btree ("occurred_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "activity_events_category_idx" ON "activity_events" USING btree ("category","occurred_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "notifications_sent_at_idx" ON "notifications" USING btree ("sent_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "solar_samples_sampled_at_idx" ON "solar_samples" USING btree ("sampled_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "thermostat_events_occurred_at_idx" ON "thermostat_events" USING btree ("occurred_at" DESC NULLS FIRST);