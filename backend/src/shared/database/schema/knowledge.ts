import { sql } from 'drizzle-orm';
import { customType, index, text, pgTable, uuid, uniqueIndex, vector } from 'drizzle-orm/pg-core';
import { createdAt, timestamptz, updatedAt } from '../columns';
import { agent, training, trainingImage } from './agents';
import { tenant } from './tenancy';

/** Dimensão fixa dos vetores; trocar exige migration e reindexação (design D8/D9). */
export const EMBEDDING_DIMENSIONS = 1536;

/** `tsvector` do Postgres: só lido pela busca por palavras, nunca gravado pela aplicação. */
const tsvector = customType<{ data: string }>({
  dataType: () => 'tsvector',
});

/**
 * Trecho consultável da base de conhecimento de um agente de motor interno (spec
 * agent-knowledge-base, design D2): um por treinamento de texto (limite de 1.028 caracteres, não há
 * divisão). Copia o texto, a validade e as tags para a busca filtrar sem juntar com `training`.
 * Toda consulta filtra `tenant_id` e `agent_id`.
 */
export const trainingChunk = pgTable(
  'training_chunk',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agent.id),
    trainingId: uuid('training_id')
      .notNull()
      .references(() => training.id, { onDelete: 'cascade' }),
    content: text('content').notNull(),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    /**
     * Texto sem acento e radicalizado em português, para a busca por palavras (design D1 da change
     * busca-hibrida-conhecimento). Gerada pelo banco a partir de `content`; `f_unaccent` é o
     * wrapper imutável criado na migration.
     */
    contentTsv: tsvector('content_tsv').generatedAlwaysAs(
      sql`to_tsvector('portuguese', public.f_unaccent("content"))`,
    ),
    /** Modelo que gerou o vetor: permite reindexar ao trocar. */
    embeddingModel: text('embedding_model').notNull(),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    expiresAt: timestamptz('expires_at'),
    /** Imagem do texto: guardada, mas ainda não enviada ao cliente final (design D10). */
    imageId: uuid('image_id').references(() => trainingImage.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('training_chunk_training_uq').on(t.trainingId),
    index('training_chunk_agent_idx').on(t.tenantId, t.agentId),
    index('training_chunk_content_tsv_idx').using('gin', t.contentTsv),
    index('training_chunk_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
);
