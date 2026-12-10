CREATE TABLE "engine_failure_trace" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"dialog_key" text NOT NULL,
	"message_id" text NOT NULL,
	"reason" text NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"rounds" jsonb NOT NULL,
	"tools" jsonb NOT NULL,
	"handed_off" boolean DEFAULT false NOT NULL,
	"handed_off_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "engine_response_trace" ADD COLUMN "rounds" jsonb;--> statement-breakpoint
ALTER TABLE "engine_failure_trace" ADD CONSTRAINT "engine_failure_trace_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_failure_trace" ADD CONSTRAINT "engine_failure_trace_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "engine_failure_trace_message_uq" ON "engine_failure_trace" USING btree ("tenant_id","message_id");--> statement-breakpoint
CREATE INDEX "engine_failure_trace_dialog_idx" ON "engine_failure_trace" USING btree ("tenant_id","agent_id","dialog_key","created_at");--> statement-breakpoint
CREATE INDEX "engine_failure_trace_created_idx" ON "engine_failure_trace" USING btree ("created_at");