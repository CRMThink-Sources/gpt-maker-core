CREATE TYPE "public"."mcp_connection_status" AS ENUM('CONNECTED', 'ERROR');--> statement-breakpoint
CREATE TABLE "agent_mcp_connection" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"gptmaker_mcp_id" text,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"url" text NOT NULL,
	"url_type" text NOT NULL,
	"auth_type" text NOT NULL,
	"headers_encrypted" text,
	"disabled_tools" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" "mcp_connection_status" DEFAULT 'ERROR' NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_mcp_connection" ADD CONSTRAINT "agent_mcp_connection_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_mcp_connection" ADD CONSTRAINT "agent_mcp_connection_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_mcp_connection_agent_idx" ON "agent_mcp_connection" USING btree ("tenant_id","agent_id");