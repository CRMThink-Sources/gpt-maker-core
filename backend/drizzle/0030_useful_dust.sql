CREATE TYPE "public"."ai_model_provider" AS ENUM('gptmaker', 'openrouter');--> statement-breakpoint
CREATE TABLE "ai_model_tenant_access" (
	"model_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_model_tenant_access_model_id_tenant_id_pk" PRIMARY KEY("model_id","tenant_id")
);
--> statement-breakpoint
CREATE TABLE "ai_pricing_setting" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"credit_value_brl" numeric(12, 6) DEFAULT '0.0788' NOT NULL,
	"usd_brl" numeric(12, 4) DEFAULT '5.5' NOT NULL,
	"margin_pct" numeric(10, 2) DEFAULT '100' NOT NULL,
	"avg_input_tokens" integer DEFAULT 3000 NOT NULL,
	"avg_output_tokens" integer DEFAULT 500 NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_pricing_setting_singleton" CHECK ("ai_pricing_setting"."id"),
	CONSTRAINT "ai_pricing_setting_positive" CHECK ("ai_pricing_setting"."credit_value_brl" > 0 and "ai_pricing_setting"."usd_brl" > 0 and "ai_pricing_setting"."margin_pct" >= 0
        and "ai_pricing_setting"."avg_input_tokens" > 0 and "ai_pricing_setting"."avg_output_tokens" > 0)
);
--> statement-breakpoint
ALTER TABLE "ai_model" ADD COLUMN "provider" "ai_model_provider" DEFAULT 'gptmaker' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_model" ADD COLUMN "openrouter_model_id" text;--> statement-breakpoint
ALTER TABLE "ai_model" ADD COLUMN "restrict_to_tenants" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_model" ADD COLUMN "price_prompt_usd" numeric(20, 12);--> statement-breakpoint
ALTER TABLE "ai_model" ADD COLUMN "price_completion_usd" numeric(20, 12);--> statement-breakpoint
ALTER TABLE "ai_model" ADD COLUMN "context_length" integer;--> statement-breakpoint
ALTER TABLE "ai_model" ADD COLUMN "price_snapshot_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_model_tenant_access" ADD CONSTRAINT "ai_model_tenant_access_model_id_ai_model_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."ai_model"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_model_tenant_access" ADD CONSTRAINT "ai_model_tenant_access_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_model_tenant_access_tenant_idx" ON "ai_model_tenant_access" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_model_openrouter_id_uq" ON "ai_model" USING btree ("openrouter_model_id") WHERE "ai_model"."openrouter_model_id" is not null and "ai_model"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "ai_model" ADD CONSTRAINT "ai_model_openrouter_fields" CHECK ("ai_model"."provider" <> 'openrouter' or (
        "ai_model"."openrouter_model_id" is not null
        and "ai_model"."price_prompt_usd" is not null
        and "ai_model"."price_completion_usd" is not null
        and "ai_model"."price_snapshot_at" is not null
      ));--> statement-breakpoint
ALTER TABLE "ai_model" ADD CONSTRAINT "ai_model_price_non_negative" CHECK (coalesce("ai_model"."price_prompt_usd", 0) >= 0 and coalesce("ai_model"."price_completion_usd", 0) >= 0);