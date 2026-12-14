CREATE EXTENSION IF NOT EXISTS unaccent;--> statement-breakpoint
-- unaccent não é IMMUTABLE; o wrapper com o dicionário fixo permite usá-lo em coluna gerada e índice.
CREATE OR REPLACE FUNCTION public.f_unaccent(text) RETURNS text AS $$
  SELECT public.unaccent('public.unaccent'::regdictionary, $1)
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT;--> statement-breakpoint
ALTER TABLE "training_chunk" ADD COLUMN "content_tsv" "tsvector" GENERATED ALWAYS AS (to_tsvector('portuguese', public.f_unaccent("content"))) STORED;--> statement-breakpoint
CREATE INDEX "training_chunk_content_tsv_idx" ON "training_chunk" USING gin ("content_tsv");