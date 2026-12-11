ALTER TYPE "public"."mcp_connection_status" ADD VALUE IF NOT EXISTS 'PENDING_AUTH';--> statement-breakpoint
ALTER TYPE "public"."mcp_connection_status" ADD VALUE IF NOT EXISTS 'REAUTH_REQUIRED';--> statement-breakpoint
CREATE TABLE "agent_mcp_oauth" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"client_info_encrypted" text,
	"tokens_encrypted" text,
	"code_verifier_encrypted" text,
	"state_hash" text,
	"state_expires_at" timestamp with time zone,
	"consumed" boolean DEFAULT false NOT NULL,
	"opener_origin" text,
	"access_expires_at" timestamp with time zone,
	"revocation_endpoint" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_mcp_connection" ADD COLUMN "tools_snapshot" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_mcp_connection" ADD COLUMN "tools_truncated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_mcp_oauth" ADD CONSTRAINT "agent_mcp_oauth_connection_id_agent_mcp_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."agent_mcp_connection"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_mcp_oauth" ADD CONSTRAINT "agent_mcp_oauth_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_mcp_oauth_connection_uq" ON "agent_mcp_oauth" USING btree ("connection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_mcp_oauth_state_hash_uq" ON "agent_mcp_oauth" USING btree ("state_hash");