CREATE TYPE "public"."engine_message_role" AS ENUM('USER', 'ASSISTANT', 'TOOL');--> statement-breakpoint
CREATE TABLE "conversation_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"dialog_key" text NOT NULL,
	"role" "engine_message_role" NOT NULL,
	"content" text NOT NULL,
	"tool_calls" text,
	"input_tokens" integer,
	"output_tokens" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "engine_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"model_id" uuid NOT NULL,
	"message_id" text NOT NULL,
	"source" text DEFAULT 'channel' NOT NULL,
	"prompt_tokens" integer NOT NULL,
	"completion_tokens" integer NOT NULL,
	"estimated_cost_usd" numeric(20, 12) NOT NULL,
	"reported_cost_usd" numeric(20, 12),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent" ALTER COLUMN "gptmaker_agent_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_usage" ADD CONSTRAINT "engine_usage_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_usage" ADD CONSTRAINT "engine_usage_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_usage" ADD CONSTRAINT "engine_usage_model_id_ai_model_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."ai_model"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversation_message_dialog_idx" ON "conversation_message" USING btree ("tenant_id","agent_id","dialog_key","created_at");--> statement-breakpoint
CREATE INDEX "conversation_message_created_idx" ON "conversation_message" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "engine_usage_message_uq" ON "engine_usage" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "engine_usage_tenant_day_idx" ON "engine_usage" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "engine_usage_agent_idx" ON "engine_usage" USING btree ("agent_id");