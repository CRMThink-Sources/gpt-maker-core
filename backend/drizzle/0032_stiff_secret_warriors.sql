-- pgvector vem na imagem do Postgres (infra/postgres); a extensão é criada aqui (spec agent-knowledge-base).
CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE TABLE "training_chunk" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"training_id" uuid NOT NULL,
	"content" text NOT NULL,
	"embedding" vector(1536) NOT NULL,
	"embedding_model" text NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"expires_at" timestamp with time zone,
	"image_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "training_chunk" ADD CONSTRAINT "training_chunk_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_chunk" ADD CONSTRAINT "training_chunk_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_chunk" ADD CONSTRAINT "training_chunk_training_id_training_id_fk" FOREIGN KEY ("training_id") REFERENCES "public"."training"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_chunk" ADD CONSTRAINT "training_chunk_image_id_training_image_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."training_image"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "training_chunk_training_uq" ON "training_chunk" USING btree ("training_id");--> statement-breakpoint
CREATE INDEX "training_chunk_agent_idx" ON "training_chunk" USING btree ("tenant_id","agent_id");--> statement-breakpoint
CREATE INDEX "training_chunk_embedding_idx" ON "training_chunk" USING hnsw ("embedding" vector_cosine_ops);