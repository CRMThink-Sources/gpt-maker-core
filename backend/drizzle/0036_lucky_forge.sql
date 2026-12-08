CREATE TABLE "engine_response_trace" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"dialog_key" text NOT NULL,
	"assistant_message_id" uuid NOT NULL,
	"message_id" text NOT NULL,
	"knowledge" text NOT NULL,
	"tools" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dialog_state" ADD COLUMN "contact_name" text;--> statement-breakpoint
ALTER TABLE "engine_response_trace" ADD CONSTRAINT "engine_response_trace_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_response_trace" ADD CONSTRAINT "engine_response_trace_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_response_trace" ADD CONSTRAINT "engine_response_trace_assistant_message_id_conversation_message_id_fk" FOREIGN KEY ("assistant_message_id") REFERENCES "public"."conversation_message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "engine_response_trace_message_uq" ON "engine_response_trace" USING btree ("assistant_message_id");--> statement-breakpoint
CREATE INDEX "engine_response_trace_dialog_idx" ON "engine_response_trace" USING btree ("tenant_id","agent_id","dialog_key");