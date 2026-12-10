CREATE TABLE "engine_call_payload" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"message_id" text NOT NULL,
	"call_index" integer NOT NULL,
	"request" text NOT NULL,
	"response" text,
	"truncated" boolean DEFAULT false NOT NULL,
	"error_kind" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "engine_call_payload" ADD CONSTRAINT "engine_call_payload_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_call_payload" ADD CONSTRAINT "engine_call_payload_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "engine_call_payload_call_uq" ON "engine_call_payload" USING btree ("tenant_id","message_id","call_index");--> statement-breakpoint
CREATE INDEX "engine_call_payload_created_idx" ON "engine_call_payload" USING btree ("created_at");