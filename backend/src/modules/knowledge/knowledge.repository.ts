import { Inject, Injectable } from '@nestjs/common';
import { and, cosineDistance, eq, gt, inArray, isNull, lte, notExists, or, sql } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import {
  agent,
  aiModel,
  training,
  trainingChunk,
  trainingImage,
} from '../../shared/database/schema/index';

export interface ChunkToSave {
  tenantId: string;
  agentId: string;
  trainingId: string;
  content: string;
  embedding: number[];
  embeddingModel: string;
  tags: string[];
  expiresAt: Date | null;
  imageId: string | null;
  /** `updated_at` do treinamento quando o texto foi lido: se mudou, a indexação ficou velha. */
  sourceUpdatedAt: Date;
}

export interface FoundChunk {
  trainingId: string;
  content: string;
  distance: number;
  /** Token público da imagem do texto; nulo sem imagem ou com a imagem já removida. */
  imageToken?: string | null;
}

/** Trecho achado por palavras: `rank` vai de 0 a 1 (`ts_rank_cd` normalizado), maior é melhor. */
export interface LexicalChunk extends FoundChunk {
  rank: number;
}

/** Imagem do trecho, só a do mesmo tenant e ainda não removida. */
const liveImageOfChunk = and(
  eq(trainingImage.id, trainingChunk.imageId),
  eq(trainingImage.tenantId, trainingChunk.tenantId),
  isNull(trainingImage.deletedAt),
);

/**
 * Acesso a `training_chunk` (design D2/D5). Toda leitura filtra `tenant_id` e `agent_id`; a
 * validade é filtrada na própria consulta, sem depender do job de expiração.
 */
@Injectable()
export class KnowledgeRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  /**
   * Grava (ou troca) o trecho do treinamento e o marca como concluído, só se o treinamento ainda
   * existe, não foi apagado nem expirado e o texto não mudou desde a leitura. Devolve `false`
   * quando a indexação ficou velha (uma edição mais nova já tem a sua própria mensagem).
   */
  async save(chunk: ChunkToSave): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          updatedAt: training.updatedAt,
          deletedAt: training.deletedAt,
          status: training.status,
        })
        .from(training)
        .where(and(eq(training.id, chunk.trainingId), eq(training.tenantId, chunk.tenantId)))
        .for('update');
      if (
        !row ||
        row.deletedAt !== null ||
        row.status === 'EXPIRED' ||
        row.updatedAt.getTime() !== chunk.sourceUpdatedAt.getTime()
      ) {
        return false;
      }
      await tx
        .insert(trainingChunk)
        .values({
          tenantId: chunk.tenantId,
          agentId: chunk.agentId,
          trainingId: chunk.trainingId,
          content: chunk.content,
          embedding: chunk.embedding,
          embeddingModel: chunk.embeddingModel,
          tags: chunk.tags,
          expiresAt: chunk.expiresAt,
          imageId: chunk.imageId,
        })
        .onConflictDoUpdate({
          target: trainingChunk.trainingId,
          set: {
            content: chunk.content,
            embedding: chunk.embedding,
            embeddingModel: chunk.embeddingModel,
            tags: chunk.tags,
            expiresAt: chunk.expiresAt,
            imageId: chunk.imageId,
            updatedAt: new Date(),
          },
        });
      // `updated_at` do treinamento não muda: ele marca a edição do texto, não o andamento.
      await tx
        .update(training)
        .set({ status: 'DONE', error: null, updatedAt: sql`${training.updatedAt}` })
        .where(and(eq(training.id, chunk.trainingId), eq(training.tenantId, chunk.tenantId)));
      return true;
    });
  }

  /** Marca a indexação como falha, se o texto ainda for o mesmo que falhou. */
  async markFailed(
    tenantId: string,
    trainingId: string,
    sourceUpdatedAt: Date,
    reason: string,
  ): Promise<void> {
    await this.db
      .update(training)
      .set({ status: 'FAILED', error: reason, updatedAt: sql`${training.updatedAt}` })
      .where(
        and(
          eq(training.id, trainingId),
          eq(training.tenantId, tenantId),
          // O banco guarda microssegundos e o Date só milissegundos: compara no mesmo grão.
          sql`date_trunc('milliseconds', ${training.updatedAt}) = ${sourceUpdatedAt.toISOString()}::timestamptz`,
        ),
      );
  }

  /**
   * Textos do agente que ainda não têm trecho tão novo quanto o texto: o que ele já tinha ao
   * trocar para o motor interno. Vazio se o agente não usa modelo interno.
   */
  async unindexedTrainingIds(
    tenantId: string,
    agentId: string,
    now = new Date(),
  ): Promise<string[]> {
    const rows = await this.db
      .select({ id: training.id })
      .from(training)
      .innerJoin(agent, eq(agent.id, training.agentId))
      .innerJoin(aiModel, eq(aiModel.id, agent.modelId))
      .where(
        and(
          eq(training.tenantId, tenantId),
          eq(training.agentId, agentId),
          eq(aiModel.provider, 'openrouter'),
          eq(training.type, 'TEXT'),
          // Texto vazio o indexador pula: não entra na lista, senão a varredura o reprocessa sempre.
          sql`btrim(coalesce(${training.content}, '')) <> ''`,
          isNull(training.deletedAt),
          inArray(training.status, ['PROCESSING', 'DONE']),
          or(isNull(training.expiresAt), gt(training.expiresAt, now)),
          notExists(
            this.db
              .select({ one: sql`1` })
              .from(trainingChunk)
              .where(
                and(
                  eq(trainingChunk.trainingId, training.id),
                  sql`${trainingChunk.updatedAt} >= ${training.updatedAt}`,
                ),
              ),
          ),
        ),
      );
    return rows.map((row) => row.id);
  }

  async removeByTraining(tenantId: string, trainingId: string): Promise<void> {
    await this.db
      .delete(trainingChunk)
      .where(and(eq(trainingChunk.trainingId, trainingId), eq(trainingChunk.tenantId, tenantId)));
  }

  /** Atualiza o que o trecho copia do treinamento (tags, validade, imagem) sem refazer o vetor. */
  async syncMeta(
    tenantId: string,
    trainingId: string,
    meta: { tags: string[]; expiresAt: Date | null; imageId: string | null },
  ): Promise<void> {
    await this.db
      .update(trainingChunk)
      .set({ ...meta, updatedAt: new Date() })
      .where(and(eq(trainingChunk.trainingId, trainingId), eq(trainingChunk.tenantId, tenantId)));
  }

  /**
   * Trechos mais próximos do vetor, só do agente (e do tenant), ainda válidos e abaixo da
   * distância máxima. Dentro de uma transação, o índice HNSW varre até achar `limit` trechos do
   * agente (`iterative_scan`): sem isso, o filtro por agente depois da varredura aproximada
   * poderia devolver poucos ou nenhum trecho num banco com muitos agentes.
   */
  async search(input: {
    tenantId: string;
    agentId: string;
    embedding: number[];
    limit: number;
    /** Sem ele, devolve os `limit` mais próximos qualquer que seja a distância (o rastro quer a menor). */
    maxDistance?: number;
    now?: Date;
  }): Promise<FoundChunk[]> {
    const now = input.now ?? new Date();
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('hnsw.iterative_scan', 'strict_order', true)`);
      const distance = cosineDistance(trainingChunk.embedding, input.embedding);
      const rows = await tx
        .select({
          trainingId: trainingChunk.trainingId,
          content: trainingChunk.content,
          distance: sql<number>`${distance}`.mapWith(Number),
          imageToken: trainingImage.publicToken,
        })
        .from(trainingChunk)
        .leftJoin(trainingImage, liveImageOfChunk)
        .where(
          and(
            eq(trainingChunk.tenantId, input.tenantId),
            eq(trainingChunk.agentId, input.agentId),
            or(isNull(trainingChunk.expiresAt), gt(trainingChunk.expiresAt, now)),
            input.maxDistance === undefined ? undefined : lte(distance, input.maxDistance),
          ),
        )
        .orderBy(distance)
        .limit(input.limit);
      return rows;
    });
  }

  /**
   * Trechos que contêm os termos da pergunta (busca por palavras, design D1/D2 da change
   * busca-hibrida-conhecimento), do agente e do tenant, ainda válidos. Os termos são combinados com
   * OU e o `rank` mínimo afasta termo genérico. Traz também a distância de cosseno do trecho.
   * Mesmos filtros de isolamento e validade da busca por sentido.
   */
  async searchLexical(input: {
    tenantId: string;
    agentId: string;
    text: string;
    embedding: number[];
    limit: number;
    minRank: number;
    now?: Date;
  }): Promise<LexicalChunk[]> {
    const now = input.now ?? new Date();
    // `websearch_to_tsquery` junta os termos com E; trocar por OU deixa a pergunta inteira valer.
    // Sem negação nem aspas: o texto do cliente não decide a semântica da consulta (`-palavra`
    // excluiria trechos). O hífen no meio da palavra ("ZX-900") fica.
    const words = input.text.replace(/(^|\s)-+/g, '$1').replace(/["!]/g, ' ');
    const query = sql`replace(websearch_to_tsquery('portuguese', public.f_unaccent(${words}))::text, ' & ', ' | ')::tsquery`;
    const rank = sql<number>`ts_rank_cd(${trainingChunk.contentTsv}, ${query}, 32)`;
    const distance = cosineDistance(trainingChunk.embedding, input.embedding);
    const rows = await this.db
      .select({
        trainingId: trainingChunk.trainingId,
        content: trainingChunk.content,
        distance: sql<number>`${distance}`.mapWith(Number),
        rank: rank.mapWith(Number),
        imageToken: trainingImage.publicToken,
      })
      .from(trainingChunk)
      .leftJoin(trainingImage, liveImageOfChunk)
      .where(
        and(
          eq(trainingChunk.tenantId, input.tenantId),
          eq(trainingChunk.agentId, input.agentId),
          or(isNull(trainingChunk.expiresAt), gt(trainingChunk.expiresAt, now)),
          sql`${trainingChunk.contentTsv} @@ ${query}`,
          sql`${rank} >= ${input.minRank}`,
        ),
      )
      .orderBy(sql`${rank} desc`, trainingChunk.trainingId)
      .limit(input.limit);
    return rows;
  }
}
