ALTER TABLE "agent" ADD COLUMN "inactivity_rules" jsonb;--> statement-breakpoint
ALTER TABLE "dialog_state" ADD COLUMN "last_agent_reply_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dialog_state" ADD COLUMN "inactivity_step" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "dialog_state_inactivity_idx" ON "dialog_state" USING btree ("last_agent_reply_at") WHERE "dialog_state"."last_agent_reply_at" IS NOT NULL AND "dialog_state"."human_active" = false;