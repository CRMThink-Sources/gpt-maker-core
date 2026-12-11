CREATE TABLE "response_analysis" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"assistant_message_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"expectation" text,
	"result" text NOT NULL,
	"model" text NOT NULL,
	"prompt_tokens" integer NOT NULL,
	"completion_tokens" integer NOT NULL,
	"reported_cost_usd" numeric(20, 12),
	"credits_charged" integer DEFAULT 0 NOT NULL,
	"partial" boolean DEFAULT false NOT NULL,
	"truncated" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "response_analysis" ADD CONSTRAINT "response_analysis_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "response_analysis" ADD CONSTRAINT "response_analysis_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "response_analysis" ADD CONSTRAINT "response_analysis_assistant_message_id_conversation_message_id_fk" FOREIGN KEY ("assistant_message_id") REFERENCES "public"."conversation_message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "response_analysis_request_uq" ON "response_analysis" USING btree ("tenant_id","assistant_message_id","request_hash");--> statement-breakpoint
CREATE INDEX "response_analysis_message_idx" ON "response_analysis" USING btree ("assistant_message_id");