ALTER TABLE "ai_model" ADD COLUMN "supports_tools" boolean;--> statement-breakpoint
ALTER TABLE "ai_model" ADD COLUMN "capabilities" jsonb;--> statement-breakpoint
ALTER TABLE "ai_model" ADD COLUMN "capabilities_snapshot_at" timestamp with time zone;