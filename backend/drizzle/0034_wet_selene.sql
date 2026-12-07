CREATE TABLE "engine_tool_call" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"tool_name" text,
	"outcome" text NOT NULL,
	"duration_ms" integer NOT NULL,
	"source" text NOT NULL,
	"message_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "engine_tool_call" ADD CONSTRAINT "engine_tool_call_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_tool_call" ADD CONSTRAINT "engine_tool_call_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "engine_tool_call_agent_idx" ON "engine_tool_call" USING btree ("tenant_id","agent_id","created_at");--> statement-breakpoint
CREATE INDEX "engine_tool_call_created_idx" ON "engine_tool_call" USING btree ("created_at");