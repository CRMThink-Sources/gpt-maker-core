CREATE TYPE "public"."notification_rule_type" AS ENUM('TRIAL_ACTIVATION', 'INVOICE_DUE');--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'TRIAL_ACTIVATION';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'INVOICE_DUE';--> statement-breakpoint
CREATE TABLE "notification_rule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" "notification_rule_type" NOT NULL,
	"days" integer NOT NULL,
	"messages" jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_rule_days_range" CHECK ("notification_rule"."days" >= 0 and "notification_rule"."days" <= 365)
);
--> statement-breakpoint
CREATE TABLE "notification_rule_tenant_override" (
	"tenant_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_rule_tenant_override_tenant_id_rule_id_pk" PRIMARY KEY("tenant_id","rule_id")
);
--> statement-breakpoint
ALTER TABLE "notification_rule_tenant_override" ADD CONSTRAINT "notification_rule_tenant_override_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_rule_tenant_override" ADD CONSTRAINT "notification_rule_tenant_override_rule_id_notification_rule_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."notification_rule"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_rule_type_days_uq" ON "notification_rule" USING btree ("type","days");
--> statement-breakpoint
-- Regras iniciais de vencimento (3 e 1 dia): assumem o lugar do aviso fixo PERIOD_ENDING, que
-- deixa de ser emitido. `{{dias}}` já sai com a unidade ("3 dias", "1 dia").
INSERT INTO "notification_rule" ("type", "days", "messages", "enabled", "created_by")
SELECT 'INVOICE_DUE', d.days, jsonb_build_object(
  'pt-BR', '[B]ThinkFlow AI[/B]: a assinatura termina em {{dias}} ({{data}}). Fale com a CRMThink para renovar e manter os agentes atendendo.',
  'en', '[B]ThinkFlow AI[/B]: your subscription ends in {{dias}} ({{data}}). Contact CRMThink to renew and keep your agents answering.',
  'es', '[B]ThinkFlow AI[/B]: la suscripción termina en {{dias}} ({{data}}). Hable con CRMThink para renovar y mantener a los agentes atendiendo.'
), true, 'system'
FROM (VALUES (3), (1)) AS d(days)
ON CONFLICT ("type", "days") DO NOTHING;
