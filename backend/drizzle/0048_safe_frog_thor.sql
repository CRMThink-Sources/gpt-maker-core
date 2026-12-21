CREATE TABLE "unanswered_question" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"dialog_id" text NOT NULL,
	"message_id" uuid,
	"question" text NOT NULL,
	"question_key" text NOT NULL,
	"reason" text NOT NULL,
	"state" text DEFAULT 'PENDENTE' NOT NULL,
	"training_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "unanswered_question" ADD CONSTRAINT "unanswered_question_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unanswered_question" ADD CONSTRAINT "unanswered_question_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "unanswered_question_dedup_idx" ON "unanswered_question" USING btree ("tenant_id","agent_id","dialog_id","question_key");--> statement-breakpoint
CREATE INDEX "unanswered_question_list_idx" ON "unanswered_question" USING btree ("tenant_id","agent_id","state","last_seen_at");--> statement-breakpoint
CREATE INDEX "unanswered_question_created_idx" ON "unanswered_question" USING btree ("created_at");