CREATE TYPE "public"."broadcast_audience_mode" AS ENUM('FILTER', 'MANUAL');--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'BROADCAST';--> statement-breakpoint
CREATE TABLE "broadcast" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"idempotency_key" text NOT NULL,
	"title" text NOT NULL,
	"messages" jsonb NOT NULL,
	"audience_mode" "broadcast_audience_mode" NOT NULL,
	"audience_filter" jsonb,
	"tenant_count" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "broadcast_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "notification_log" ADD COLUMN "broadcast_id" uuid;--> statement-breakpoint
ALTER TABLE "notification_log" ADD CONSTRAINT "notification_log_broadcast_id_broadcast_id_fk" FOREIGN KEY ("broadcast_id") REFERENCES "public"."broadcast"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notification_log_broadcast_idx" ON "notification_log" USING btree ("broadcast_id");