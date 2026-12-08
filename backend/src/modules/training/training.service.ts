import {
  type WithGptmakerId,
  hasGptmakerId,
  requireGptmakerId,
} from '../../shared/http/agent-mirror';
import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  createTrainingSchema,
  type CreateTrainingInput,
  type ListTrainingsQuery,
  type TrainingImageView,
  type TrainingInterval,
  TRAINING_IMAGE_MAX_BYTES,
  type TrainingListResponse,
  type TrainingUsage,
  type UploadedTrainingImage,
  type TrainingView,
  type UpdateTrainingInput,
  type UpdateTrainingSettingsInput,
  updateTrainingSchema,
  updateTrainingSettingsSchema,
} from '@gptmaker/contracts';
import {
  and,
  asc,
  count,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
  sum,
} from 'drizzle-orm';
import type Redis from 'ioredis';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { currentContext } from '../../shared/context/request-context';
import { DB, type Database } from '../../shared/database/database.module';
import {
  aiModel,
  planEntitlement,
  subscriptionState,
  training,
  trainingImage,
} from '../../shared/database/schema/index';
import { DomainError } from '../../shared/http/api-exception.filter';
import { DistributedLock } from '../../shared/redis/distributed-lock';
import { REDIS } from '../../shared/redis/redis.module';
import { ObjectStorage } from '../../shared/storage/object-storage';
import { type Agent, AgentRepository } from '../agents';
import { KnowledgeService } from '../knowledge';
import {
  GptMakerClient,
  GptMakerError,
  type GptMakerCreateTraining,
  type GptMakerTraining,
  type GptMakerTrainingType,
} from '../gptmaker';
import { sniffImage } from './image-sniff';
import { interpretCallback } from './training-callback';
import {
  type TrainingImage as TrainingImageRow,
  TrainingImageService,
} from './training-image.service';
import { listRemoteTrainings, matcherFor, sameUrl, type Training } from './training-remote';

export type { Training };

/**
 * Que treinamentos o cliente cria à mão num agente (spec agent-training: site e vídeo só no modo
 * avançado; texto sempre liberado, ao lado dos itens da função). Registrada pelo módulo das funções, que não pode
 * ser importado daqui (ele depende deste). Devolve o motivo da recusa, ou `null`.
 */
export interface TrainingMediaPolicy {
  refusal(agentId: string, type: 'TEXT' | 'WEBSITE' | 'VIDEO'): Promise<string | null>;
}

/** Acesso da publicação da função: só ela cria, edita e remove os treinamentos gerados. */
export interface ManagedAccess {
  managed?: boolean;
}

// Criação, listagem para achar o id e o eventual desfazer, com retentativas do GPTMaker.
const LOCK_TTL_MS = 120_000;
const LOCK_WAIT_MS = 30_000;
const MB = 1024 * 1024;
const toMb = (bytes: number) => Math.round(bytes / MB);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Treinamentos dos agentes do tenant (spec agent-training). O registro local nasce `PROCESSING`
 * antes da chamada ao GPTMaker, para o `callbackUrl` achá-lo mesmo se chegar rápido; se o GPTMaker
 * recusar, o registro e o documento são descartados. Treinamento não debita créditos.
 */
@Injectable()
export class TrainingService {
  private readonly logger = new Logger(TrainingService.name);
  private readonly lock: DistributedLock;
  private mediaPolicy: TrainingMediaPolicy | null = null;

  constructor(
    private readonly agents: AgentRepository,
    private readonly gptmaker: GptMakerClient,
    private readonly storage: ObjectStorage,
    private readonly images: TrainingImageService,
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) redis: Redis,
    @Inject(ENV) private readonly env: Env,
    private readonly knowledge: KnowledgeService,
  ) {
    this.lock = new DistributedLock(redis);
  }

  registerMediaPolicy(policy: TrainingMediaPolicy): void {
    this.mediaPolicy = policy;
  }

  /**
   * Treinamentos do agente por página, com filtros (spec training-listing). `usage` é do tenant
   * inteiro, sem filtros; `availableTags` são as tags usadas por qualquer treinamento do agente.
   */
  async list(
    tenantId: string,
    agentId: string,
    query: ListTrainingsQuery,
  ): Promise<TrainingListResponse> {
    const owner = await this.agents.getById(tenantId, agentId);
    const base = and(
      eq(training.tenantId, tenantId),
      eq(training.agentId, owner.id),
      isNull(training.deletedAt),
    );
    const filters = [base];
    if (query.q) {
      const like = `%${escapeLike(query.q)}%`;
      filters.push(
        or(
          ilike(training.content, like),
          ilike(training.url, like),
          ilike(training.documentName, like),
        ),
      );
    }
    if (query.type.length) filters.push(inArray(training.type, query.type));
    if (query.status.length) filters.push(inArray(training.status, query.status));
    if (query.tags.length) {
      const list = sql.join(
        query.tags.map((tag) => sql`${tag}`),
        sql`, `,
      );
      filters.push(sql`${training.tags} && ARRAY[${list}]::text[]`);
    }
    const where = and(...filters);

    const [rows, [totalRow], tagRows, usage] = await Promise.all([
      this.db
        .select()
        .from(training)
        .where(where)
        .orderBy(asc(training.createdAt), asc(training.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(training).where(where),
      this.db
        .selectDistinct({ tag: sql<string>`unnest(${training.tags})` })
        .from(training)
        .where(base),
      this.usage(tenantId),
    ]);
    const images = await this.images.findMany(
      rows.flatMap((row) => (row.imageId ? [row.imageId] : [])),
    );
    const total = totalRow?.total ?? 0;
    return {
      trainings: await Promise.all(rows.map((row) => this.view(row, images))),
      usage,
      page: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
      availableTags: tagRows.map((entry) => entry.tag).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    };
  }

  /**
   * Limites do plano (spec agent-training) e o uso atual, somando os agentes do tenant. Sem plano
   * na projeção local, valem os padrões do ambiente; coluna nula no plano é sem limite.
   */
  async usage(tenantId: string): Promise<TrainingUsage> {
    const [limits, [used], [images]] = await Promise.all([
      this.limitsOf(tenantId),
      this.db
        .select({ trainings: count(), documentBytes: sum(training.documentSizeBytes) })
        .from(training)
        .where(
          and(
            eq(training.tenantId, tenantId),
            isNull(training.deletedAt),
            // Expirado já saiu do GPTMaker e do storage: não ocupa o plano (spec training-expiration).
            ne(training.status, 'EXPIRED'),
          ),
        ),
      // Imagens contam na mesma cota dos documentos, ligadas ou não (spec agent-training-image).
      this.db
        .select({ imageBytes: sum(trainingImage.sizeBytes) })
        .from(trainingImage)
        .where(and(eq(trainingImage.tenantId, tenantId), isNull(trainingImage.deletedAt))),
    ]);
    return {
      trainings: { used: used?.trainings ?? 0, limit: limits.maxTrainings },
      documentBytes: {
        used: Number(used?.documentBytes ?? 0) + Number(images?.imageBytes ?? 0),
        limit: limits.maxDocumentBytes,
      },
    };
  }

  /** Texto, site ou vídeo; com `managed`, texto gerado pela função do agente. */
  async create(
    tenantId: string,
    agentId: string,
    raw: CreateTrainingInput,
    access: ManagedAccess = {},
  ): Promise<TrainingView> {
    const input = createTrainingSchema.parse(raw);
    const found = await this.agents.getById(tenantId, agentId);
    if (await this.isInternal(found)) return this.createInternal(found, input, access);
    const owner = this.trainableAgent(found);
    const refusal =
      access.managed || !this.mediaPolicy
        ? null
        : await this.mediaPolicy.refusal(owner.id, input.type);
    if (refusal) throw new DomainError(refusal, REFUSALS[refusal] ?? refusal, HttpStatus.CONFLICT);
    if (access.managed && (input.tags?.length || input.expiresAt)) {
      throw new DomainError(
        'TRAINING_MANAGED_NO_SETTINGS',
        'Treinamento gerado pela função não aceita tags nem expiração',
        HttpStatus.BAD_REQUEST,
      );
    }
    const callback = this.newCallback();
    const settings = {
      tags: input.tags ?? [],
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
    };

    switch (input.type) {
      case 'TEXT': {
        const image = input.imageId ? await this.usableImage(owner, input.imageId) : null;
        return this.createRemoteAndLocal(
          owner,
          {
            type: 'TEXT',
            content: input.text,
            imageId: image?.id ?? null,
            callbackTokenHash: callback.hash,
            managed: access.managed === true,
            ...settings,
          },
          {
            type: 'TEXT',
            text: input.text,
            ...(image && { image: await this.images.imageUrlFor(image) }),
            callbackUrl: callback.url,
          },
          (remote) => remote.text?.trim() === input.text,
        );
      }
      case 'WEBSITE':
        return this.createRemoteAndLocal(
          owner,
          {
            type: 'WEBSITE',
            url: input.url,
            trainingSubPages: input.trainingSubPages,
            trainingInterval: input.trainingInterval,
            callbackTokenHash: callback.hash,
            ...settings,
          },
          {
            type: 'WEBSITE',
            website: input.url,
            trainingSubPages: input.trainingSubPages ? 'ACTIVE' : 'DISABLED',
            trainingInterval: input.trainingInterval,
            callbackUrl: callback.url,
          },
          (remote) => sameUrl(remote.website, input.url),
        );
      case 'VIDEO':
        return this.createRemoteAndLocal(
          owner,
          { type: 'VIDEO', url: input.url, callbackTokenHash: callback.hash, ...settings },
          { type: 'VIDEO', video: input.url, callbackUrl: callback.url },
          (remote) => sameUrl(remote.video, input.url),
        );
    }
  }

  /**
   * Edita o texto de um treinamento `TEXT` (o GPTMaker só edita esse tipo). O GPTMaker é
   * atualizado antes do registro local; texto igual ao atual não chama nada.
   */
  async updateText(
    tenantId: string,
    agentId: string,
    id: string,
    raw: UpdateTrainingInput,
    access: ManagedAccess = {},
  ): Promise<TrainingView> {
    const input = updateTrainingSchema.parse(raw);
    const found = await this.agents.getById(tenantId, agentId);
    if (await this.isInternal(found)) return this.updateTextInternal(found, id, input, access);
    const owner = this.trainableAgent(found);
    return this.withAgentLock(owner.id, async () => {
      const row = await this.getRow(owner, id);
      assertAccess(row, access);
      assertNotExpired(row);
      if (row.type !== 'TEXT') {
        throw new DomainError(
          'TRAINING_NOT_EDITABLE',
          'Só treinamentos de texto podem ser editados; remova este e crie outro',
          HttpStatus.CONFLICT,
        );
      }
      const text = input.text ?? row.content ?? '';
      const nextImageId = input.imageId === undefined ? row.imageId : input.imageId;
      const imageChanged = nextImageId !== row.imageId;
      if (text === row.content && !imageChanged) return this.view(row);

      const nextImage =
        imageChanged && nextImageId ? await this.usableImage(owner, nextImageId, row.id) : null;

      const remoteId = await this.remoteIdOf(owner, row);
      if (!remoteId) {
        throw new DomainError(
          'TRAINING_NOT_READY',
          'O treinamento ainda está sendo registrado no GPTMaker; tente de novo em instantes',
          HttpStatus.CONFLICT,
        );
      }
      // Sempre manda a imagem que o treinamento deve ficar com: a nova, a atual (mudou só o texto)
      // ou `null` (removida). A URL da atual é gerada de novo.
      const keep = !imageChanged && row.imageId ? await this.images.find(row.imageId) : null;
      const target = imageChanged ? nextImage : keep;
      const image = target
        ? await this.images.imageUrlFor(target)
        : imageChanged
          ? null
          : undefined;
      await this.callGptMaker(() =>
        this.gptmaker.updateTextTraining(remoteId, { text, ...(image !== undefined && { image }) }),
      );
      const [updated] = await this.db
        .update(training)
        .set({ content: text, imageId: nextImageId ?? null, gptmakerTrainingId: remoteId })
        .where(eq(training.id, row.id))
        .returning();
      if (imageChanged) await this.images.discard(row.imageId);
      return this.view(updated!);
    });
  }

  /**
   * Tags e expiração de qualquer tipo de treinamento (spec training-tags, training-expiration).
   * Só grava aqui: não chama o GPTMaker nem muda o `status`.
   */
  async updateSettings(
    tenantId: string,
    agentId: string,
    id: string,
    raw: UpdateTrainingSettingsInput,
  ): Promise<TrainingView> {
    const input = updateTrainingSettingsSchema.parse(raw);
    const owner = await this.agents.getById(tenantId, agentId);
    return this.withAgentLock(owner.id, async () => {
      const row = await this.getRow(owner, id);
      // Tags valem também para o treinamento da função (só organização, não mexe no conteúdo);
      // a expiração não, porque a publicação da função é quem o mantém.
      if (row.managed && input.expiresAt !== undefined) {
        throw new DomainError(
          'TRAINING_MANAGED_NO_EXPIRY',
          'Treinamento gerado pela função não aceita expiração',
          HttpStatus.BAD_REQUEST,
        );
      }
      assertNotExpired(row);
      const patch: Partial<typeof training.$inferInsert> = {};
      if (input.tags !== undefined) patch.tags = input.tags;
      if (input.expiresAt !== undefined) {
        patch.expiresAt = input.expiresAt === null ? null : new Date(input.expiresAt);
      }
      const [updated] = await this.db
        .update(training)
        .set(patch)
        .where(and(eq(training.id, row.id), eq(training.tenantId, tenantId)))
        .returning();
      // O trecho da base de conhecimento copia tags e validade (agente de motor interno).
      if (updated!.type === 'TEXT') {
        await this.knowledge.syncMeta(tenantId, updated!.id, {
          tags: updated!.tags,
          expiresAt: updated!.expiresAt,
          imageId: updated!.imageId,
        });
      }
      return this.view(updated!);
    });
  }

  /**
   * Remove no GPTMaker e marca o registro local como removido; o documento sai do storage. Já
   * ausente no GPTMaker (ou agente fora de sincronia, sem treinamentos lá) só remove aqui.
   */
  async remove(
    tenantId: string,
    agentId: string,
    id: string,
    access: ManagedAccess = {},
  ): Promise<void> {
    const found = await this.agents.getById(tenantId, agentId);
    if (await this.isInternal(found)) return this.removeInternal(found, id, access);
    const owner = requireGptmakerId(found);
    await this.withAgentLock(owner.id, async () => {
      const row = await this.getRow(owner, id);
      assertAccess(row, access);
      // Expirado já foi retirado do GPTMaker e da mídia pelo job: só sai da lista.
      if (row.status !== 'EXPIRED') await this.deleteRemoteAndMedia(owner, row);
      await this.db.update(training).set({ deletedAt: new Date() }).where(eq(training.id, row.id));
    });
  }

  /**
   * Apaga o treinamento no GPTMaker (ausente lá conta como apagado; agente fora de sincronia ou
   * sem id remoto não chama nada) e descarta documento e imagem do storage.
   */
  private async deleteRemoteAndMedia(
    owner: WithGptmakerId<Agent> | undefined,
    row: Training,
  ): Promise<void> {
    if (owner && owner.status !== 'OUT_OF_SYNC') {
      const remoteId = await this.remoteIdOf(owner, row);
      if (remoteId) {
        await this.callGptMaker(async () => {
          try {
            await this.gptmaker.deleteTraining(remoteId);
          } catch (error) {
            if (!(error instanceof GptMakerError && error.kind === 'NOT_FOUND')) throw error;
          }
        });
      }
    }
    if (row.documentKey) await this.discardObject(row.documentKey);
    await this.images.discard(row.imageId);
  }

  /**
   * Expira um treinamento vencido (spec training-expiration; chamado pelo job). Sob o lock do
   * agente, relê a linha e só age se ainda estiver vencida e ativa. O GPTMaker é apagado antes de
   * marcar localmente: falha remota deixa tudo como estava e o job tenta de novo. Agente já
   * removido não tem o que apagar lá. Devolve `true` se expirou; erros sobem para o job registrar.
   */
  async expire(
    ref: { id: string; tenantId: string; agentId: string },
    now = new Date(),
  ): Promise<boolean> {
    const found = await this.agents.findById(ref.tenantId, ref.agentId);
    // Sem espelho no GPTMaker, ou com modelo interno (treinamento só local), não há o que apagar lá.
    const internal = found ? await this.isInternal(found) : false;
    const owner = found && !internal && hasGptmakerId(found) ? found : undefined;
    return this.withAgentLock(ref.agentId, async () => {
      const [row] = await this.db
        .select()
        .from(training)
        .where(
          and(
            eq(training.id, ref.id),
            eq(training.tenantId, ref.tenantId),
            isNull(training.deletedAt),
            ne(training.status, 'EXPIRED'),
            eq(training.managed, false),
            isNotNull(training.expiresAt),
            lte(training.expiresAt, now),
          ),
        );
      if (!row) return false;
      await this.deleteRemoteAndMedia(owner ?? undefined, row);
      await this.db
        .update(training)
        .set({ status: 'EXPIRED', expiredAt: now, error: null, documentKey: null, imageId: null })
        .where(and(eq(training.id, row.id), eq(training.tenantId, ref.tenantId)));
      // O agente deixa de usar o texto já na próxima resposta (base de conhecimento).
      await this.knowledge.remove(ref.tenantId, row.id);
      return true;
    });
  }

  /**
   * Reenvia um treinamento `FAILED` com o mesmo conteúdo, no mesmo registro (não conta de novo
   * no limite). A tentativa anterior é removida do GPTMaker, se chegou a existir lá. Documento
   * reenviado usa o objeto já guardado no storage, com URL pré-assinada nova.
   */
  async retry(tenantId: string, agentId: string, id: string): Promise<TrainingView> {
    const found = await this.agents.getById(tenantId, agentId);
    if (await this.isInternal(found)) return this.retryInternal(found, id);
    const owner = this.trainableAgent(found);
    return this.withAgentLock(owner.id, async () => {
      const row = await this.getRow(owner, id);
      assertNotExpired(row);
      if (row.status !== 'FAILED') {
        throw new DomainError(
          'TRAINING_NOT_FAILED',
          'Só treinamentos com falha podem ser reenviados',
          HttpStatus.CONFLICT,
        );
      }
      if (row.type === 'DOCUMENT' && !row.documentKey) {
        throw new DomainError(
          'TRAINING_NOT_RETRYABLE',
          'O arquivo deste documento não está guardado aqui; remova e envie o documento de novo',
          HttpStatus.CONFLICT,
        );
      }

      if (row.gptmakerTrainingId) {
        const previous = row.gptmakerTrainingId;
        await this.callGptMaker(async () => {
          try {
            await this.gptmaker.deleteTraining(previous);
          } catch (error) {
            if (!(error instanceof GptMakerError && error.kind === 'NOT_FOUND')) throw error;
          }
        });
      }
      const callback = this.newCallback();
      const remote = await this.remotePayloadOf(row, callback.url);
      await this.db
        .update(training)
        .set({
          status: 'PROCESSING',
          error: null,
          gptmakerTrainingId: null,
          callbackTokenHash: callback.hash,
        })
        .where(eq(training.id, row.id));

      let created: { id: string | null };
      try {
        created = await this.callGptMaker(() =>
          this.gptmaker.createTraining(owner.gptmakerAgentId, remote),
        );
      } catch (error) {
        await this.db
          .update(training)
          .set({ status: 'FAILED', error: 'O reenvio não chegou ao GPTMaker. Tente de novo' })
          .where(eq(training.id, row.id));
        throw error;
      }

      let gptmakerTrainingId: string | null = await this.unclaimed(created.id);
      try {
        gptmakerTrainingId ??= await this.findCreated(owner, row.type, matcherFor(row));
      } catch (error) {
        this.logger.warn(
          { trainingId: row.id, err: error },
          'reenvio sem id local; a sync completa',
        );
      }
      const [updated] = await this.db
        .update(training)
        .set({ gptmakerTrainingId })
        .where(eq(training.id, row.id))
        .returning();
      return this.view(updated!);
    });
  }

  /** Corpo de criação no GPTMaker a partir do registro local (reenvio). */
  private async remotePayloadOf(
    row: Training,
    callbackUrl: string,
  ): Promise<GptMakerCreateTraining> {
    switch (row.type) {
      case 'TEXT': {
        const image = row.imageId ? await this.images.find(row.imageId) : undefined;
        return {
          type: 'TEXT',
          text: row.content ?? '',
          ...(image && { image: await this.images.imageUrlFor(image) }),
          callbackUrl,
        };
      }
      case 'WEBSITE':
        return {
          type: 'WEBSITE',
          website: row.url ?? '',
          trainingSubPages: row.trainingSubPages ? 'ACTIVE' : 'DISABLED',
          trainingInterval: (row.trainingInterval as TrainingInterval | null) ?? 'NEVER',
          callbackUrl,
        };
      case 'VIDEO':
        return { type: 'VIDEO', video: row.url ?? '', callbackUrl };
      case 'DOCUMENT':
        return {
          type: 'DOCUMENT',
          documentUrl: await this.storage.presignedUrl(row.documentKey!),
          documentName: row.documentName ?? 'documento',
          documentMimetype: row.documentMimetype ?? 'application/octet-stream',
          callbackUrl,
        };
    }
  }

  /** Treinamento não removido do agente (já conferido como do tenant); 404 caso contrário. */
  private async getRow(owner: Agent, id: string): Promise<Training> {
    const [row] = UUID.test(id)
      ? await this.db
          .select()
          .from(training)
          .where(
            and(
              eq(training.id, id),
              eq(training.tenantId, owner.tenantId),
              eq(training.agentId, owner.id),
              isNull(training.deletedAt),
            ),
          )
      : [];
    if (!row) {
      throw new DomainError(
        'TRAINING_NOT_FOUND',
        'Treinamento não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }
    return row;
  }

  /**
   * Id do GPTMaker; se a criação não conseguiu identificá-lo, tenta de novo pelo conteúdo e o
   * grava. `null` se ainda não aparece na listagem do GPTMaker.
   */
  private async remoteIdOf(owner: WithGptmakerId<Agent>, row: Training): Promise<string | null> {
    if (row.gptmakerTrainingId) return row.gptmakerTrainingId;
    const found = await this.callGptMaker(() => this.findCreated(owner, row.type, matcherFor(row)));
    if (found) {
      await this.db
        .update(training)
        .set({ gptmakerTrainingId: found })
        .where(eq(training.id, row.id));
    }
    return found;
  }

  /**
   * `callbackUrl` do GPTMaker (spec agent-training): o token identifica o treinamento. Status
   * reconhecido atualiza o registro (`FAILED` guarda o motivo, para o usuário reenviar); corpo
   * não reconhecido só vai para o log. Repetir o callback dá o mesmo resultado.
   */
  async applyCallback(token: string, payload: unknown): Promise<void> {
    const [row] = await this.db
      .select()
      .from(training)
      .where(
        and(eq(training.callbackTokenHash, hashCallbackToken(token)), isNull(training.deletedAt)),
      );
    if (!row) {
      throw new DomainError(
        'TRAINING_CALLBACK_INVALID',
        'Callback de treinamento desconhecido',
        HttpStatus.NOT_FOUND,
      );
    }

    // Callback tardio de um treinamento já expirado (e apagado no GPTMaker): não ressuscita.
    if (row.status === 'EXPIRED') return;

    const outcome = interpretCallback(payload);
    // Formato não documentado: o corpo fica no log até ser confirmado em staging (tarefa 10.1).
    this.logger.log(
      { trainingId: row.id, outcome: outcome.status, payload: truncatedJson(payload) },
      'callback de treinamento recebido',
    );

    const patch: Partial<typeof training.$inferInsert> = {};
    if (outcome.status === 'DONE') Object.assign(patch, { status: 'DONE', error: null });
    if (outcome.status === 'FAILED') {
      Object.assign(patch, { status: 'FAILED', error: outcome.error });
    }
    if (!row.gptmakerTrainingId && outcome.gptmakerTrainingId) {
      const [taken] = await this.db
        .select({ id: training.id })
        .from(training)
        .where(
          and(eq(training.gptmakerTrainingId, outcome.gptmakerTrainingId), ne(training.id, row.id)),
        );
      if (!taken) patch.gptmakerTrainingId = outcome.gptmakerTrainingId;
    }
    if (Object.keys(patch).length === 0) return;
    await this.db.update(training).set(patch).where(eq(training.id, row.id));
  }

  /**
   * Recusa com `PLAN_TRAINING_LIMIT` antes de qualquer chamada ao GPTMaker. Conferido no lock do
   * agente: dois agentes do mesmo tenant ao mesmo tempo podem passar um treinamento do limite.
   */
  private async assertWithinLimits(
    tenantId: string,
    documentBytes: number,
    newTraining = true,
  ): Promise<void> {
    const usage = await this.usage(tenantId);
    const { trainings, documentBytes: storage } = usage;
    if (newTraining && trainings.limit !== null && trainings.used + 1 > trainings.limit) {
      throw new DomainError(
        'PLAN_TRAINING_LIMIT',
        `Seu plano permite até ${trainings.limit} treinamentos. Remova algum ou mude de plano`,
        HttpStatus.UNPROCESSABLE_ENTITY,
        { kind: 'trainings', ...trainings },
      );
    }
    if (
      documentBytes > 0 &&
      storage.limit !== null &&
      storage.used + documentBytes > storage.limit
    ) {
      throw new DomainError(
        'PLAN_TRAINING_LIMIT',
        `Seu plano permite até ${toMb(storage.limit)} MB em documentos e imagens. Remova algum ou mude de plano`,
        HttpStatus.UNPROCESSABLE_ENTITY,
        { kind: 'documentBytes', ...storage },
      );
    }
  }

  private async limitsOf(
    tenantId: string,
  ): Promise<{ maxTrainings: number | null; maxDocumentBytes: number | null }> {
    const [plan] = await this.db
      .select({
        maxTrainings: planEntitlement.maxTrainings,
        maxDocumentStorageMb: planEntitlement.maxDocumentStorageMb,
      })
      .from(subscriptionState)
      .innerJoin(planEntitlement, eq(planEntitlement.planSpaId, subscriptionState.planId))
      .where(eq(subscriptionState.tenantId, tenantId));
    if (!plan) {
      return {
        maxTrainings: this.env.TRAINING_DEFAULT_MAX_TRAININGS,
        maxDocumentBytes: this.env.TRAINING_DEFAULT_MAX_STORAGE_MB * MB,
      };
    }
    return {
      maxTrainings: plan.maxTrainings,
      maxDocumentBytes: plan.maxDocumentStorageMb === null ? null : plan.maxDocumentStorageMb * MB,
    };
  }

  /**
   * Upload da imagem de um treinamento de texto (spec agent-training-image): PNG, JPEG ou WebP
   * conferidos pelo conteúdo, até 5 MB, dentro da cota do plano. Devolve o id para ligar a um
   * treinamento (manual ou item da função).
   */
  async uploadImage(
    tenantId: string,
    agentId: string,
    file: { originalname?: string; buffer?: Buffer } | undefined,
  ): Promise<UploadedTrainingImage> {
    const owner = await this.agents.getById(tenantId, agentId);
    const body = file?.buffer;
    if (!body || body.length === 0) {
      throw new DomainError(
        'TRAINING_IMAGE_INVALID',
        'Envie uma imagem no campo "file"',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (body.length > TRAINING_IMAGE_MAX_BYTES) {
      throw new DomainError(
        'TRAINING_IMAGE_TOO_LARGE',
        `A imagem passa do limite de ${toMb(TRAINING_IMAGE_MAX_BYTES)} MB`,
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
    }
    const kind = sniffImage(body);
    if (!kind) {
      throw new DomainError(
        'TRAINING_IMAGE_INVALID_TYPE',
        'Só imagens PNG, JPEG e WebP são aceitas',
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      );
    }
    return this.withAgentLock(owner.id, async () => {
      await this.assertWithinLimits(tenantId, body.length, false);
      const row = await this.images.store({
        tenantId,
        agentId: owner.id,
        fileName: (file?.originalname ?? `imagem.${kind.ext}`).slice(0, 200),
        mimetype: kind.mimetype,
        ext: kind.ext,
        body,
      });
      return { ...(await this.images.view(row)), fileName: row.fileName };
    });
  }

  /** Imagem do agente, ainda não usada por outro treinamento (`exceptTrainingId` é o próprio). */
  private async usableImage(owner: Agent, imageId: string, exceptTrainingId?: string) {
    const image = await this.images.resolve(owner.tenantId, owner.id, imageId);
    const [inUse] = await this.db
      .select({ id: training.id })
      .from(training)
      .where(and(eq(training.imageId, image.id), isNull(training.deletedAt)));
    if (inUse && inUse.id !== exceptTrainingId) {
      throw new DomainError(
        'TRAINING_IMAGE_IN_USE',
        'Esta imagem já está em outro treinamento; envie a imagem de novo',
        HttpStatus.CONFLICT,
      );
    }
    return image;
  }

  /** Visão do treinamento com a miniatura da imagem (URL de leitura temporária). */
  private async view(
    row: Training,
    preloaded?: Map<string, TrainingImageRow>,
  ): Promise<TrainingView> {
    if (!row.imageId) return toView(row);
    const image = preloaded?.get(row.imageId) ?? (await this.images.find(row.imageId));
    return toView(row, image ? await this.images.view(image) : null);
  }

  /** Agente do tenant (404 se de outro) e sincronizado com o GPTMaker. */
  private trainableAgent(owner: Agent): WithGptmakerId<Agent> {
    if (owner.status === 'OUT_OF_SYNC') {
      throw new DomainError(
        'AGENT_OUT_OF_SYNC',
        'O agente não foi encontrado no GPTMaker; fale com o suporte',
        HttpStatus.CONFLICT,
      );
    }
    return requireGptmakerId(owner);
  }

  /**
   * Agente de motor interno (modelo do OpenRouter): treinamento só local, indexado na base de
   * conhecimento própria, sem nenhuma chamada ao GPTMaker (spec agent-knowledge-base). Vale mesmo
   * com espelho no GPTMaker, que o agente mantém ao trocar de modelo.
   */
  private async isInternal(owner: Agent): Promise<boolean> {
    const [model] = await this.db
      .select({ provider: aiModel.provider })
      .from(aiModel)
      .where(eq(aiModel.id, owner.modelId));
    return model?.provider === 'openrouter';
  }

  /** Só texto (manual ou gerado pela função): site, vídeo e documento ainda não. */
  private assertInternalTextOnly(type: string): void {
    if (type !== 'TEXT') {
      throw new DomainError(
        'TRAINING_TYPE_UNAVAILABLE_ENGINE',
        'Este agente usa o motor interno: por enquanto só treinamentos de texto estão disponíveis nele',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }

  private async createInternal(
    owner: Agent,
    input: CreateTrainingInput,
    access: ManagedAccess,
  ): Promise<TrainingView> {
    this.assertInternalTextOnly(input.type);
    if (access.managed && (input.tags?.length || input.expiresAt)) {
      throw new DomainError(
        'TRAINING_MANAGED_NO_SETTINGS',
        'Treinamento gerado pela função não aceita tags nem expiração',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (input.type !== 'TEXT') throw new Error('inalcançável');
    const image = input.imageId ? await this.usableImage(owner, input.imageId) : null;
    const row = await this.withAgentLock(owner.id, async () => {
      await this.assertWithinLimits(owner.tenantId, 0);
      const [created] = await this.db
        .insert(training)
        .values({
          tenantId: owner.tenantId,
          agentId: owner.id,
          type: 'TEXT',
          content: input.text,
          imageId: image?.id ?? null,
          managed: access.managed === true,
          tags: input.tags ?? [],
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
          status: 'PROCESSING',
        })
        .returning();
      return created!;
    });
    await this.knowledge.requestIndex(owner.tenantId, row.id);
    return this.view(row);
  }

  private async updateTextInternal(
    owner: Agent,
    id: string,
    input: UpdateTrainingInput,
    access: ManagedAccess,
  ): Promise<TrainingView> {
    return this.withAgentLock(owner.id, async () => {
      const row = await this.getRow(owner, id);
      assertAccess(row, access);
      assertNotExpired(row);
      this.assertInternalTextOnly(row.type);
      const text = input.text ?? row.content ?? '';
      const nextImageId = input.imageId === undefined ? row.imageId : input.imageId;
      const imageChanged = nextImageId !== row.imageId;
      const textChanged = text !== row.content;
      if (!textChanged && !imageChanged) return this.view(row);
      if (imageChanged && nextImageId) await this.usableImage(owner, nextImageId, row.id);

      // Texto novo volta a processando: o agente segue usando o texto anterior até o novo estar
      // indexado. Só a imagem mudou: o texto indexado continua valendo.
      const [updated] = await this.db
        .update(training)
        .set({
          content: text,
          imageId: nextImageId ?? null,
          ...(textChanged && { status: 'PROCESSING' as const, error: null }),
        })
        .where(and(eq(training.id, row.id), eq(training.tenantId, owner.tenantId)))
        .returning();
      if (imageChanged) await this.images.discard(row.imageId);
      if (textChanged) {
        await this.knowledge.requestIndex(owner.tenantId, row.id);
      } else {
        await this.knowledge.syncMeta(owner.tenantId, row.id, {
          tags: updated!.tags,
          expiresAt: updated!.expiresAt,
          imageId: updated!.imageId,
        });
      }
      return this.view(updated!);
    });
  }

  private async removeInternal(owner: Agent, id: string, access: ManagedAccess): Promise<void> {
    await this.withAgentLock(owner.id, async () => {
      const row = await this.getRow(owner, id);
      assertAccess(row, access);
      await this.images.discard(row.imageId);
      await this.db
        .update(training)
        .set({ deletedAt: new Date() })
        .where(and(eq(training.id, row.id), eq(training.tenantId, owner.tenantId)));
      await this.knowledge.remove(owner.tenantId, row.id);
    });
  }

  private async retryInternal(owner: Agent, id: string): Promise<TrainingView> {
    const row = await this.withAgentLock(owner.id, async () => {
      const found = await this.getRow(owner, id);
      assertNotExpired(found);
      if (found.status !== 'FAILED') {
        throw new DomainError(
          'TRAINING_NOT_FAILED',
          'Só treinamentos com falha podem ser reenviados',
          HttpStatus.CONFLICT,
        );
      }
      this.assertInternalTextOnly(found.type);
      const [updated] = await this.db
        .update(training)
        .set({ status: 'PROCESSING', error: null })
        .where(and(eq(training.id, found.id), eq(training.tenantId, owner.tenantId)))
        .returning();
      return updated!;
    });
    await this.knowledge.requestIndex(owner.tenantId, row.id);
    return this.view(row);
  }

  /**
   * O GPTMaker não devolve o id do treinamento criado: depois de criar, lista os do tipo e fica
   * com o novo (id ainda sem registro local) que casa com o conteúdo. Criações do mesmo agente são
   * serializadas para essa busca não confundir dois treinamentos novos. Sem id, o registro segue
   * `PROCESSING` e a sincronização com o GPTMaker o completa.
   */
  private async createRemoteAndLocal(
    owner: WithGptmakerId<Agent>,
    local: Omit<typeof training.$inferInsert, 'tenantId' | 'agentId'>,
    remote: GptMakerCreateTraining,
    matches: (candidate: GptMakerTraining) => boolean,
  ): Promise<TrainingView> {
    return this.withAgentLock(owner.id, async () => {
      await this.assertWithinLimits(owner.tenantId, local.documentSizeBytes ?? 0);
      const [row] = await this.db
        .insert(training)
        .values({ ...local, tenantId: owner.tenantId, agentId: owner.id, status: 'PROCESSING' })
        .returning();

      let created: { id: string | null };
      try {
        created = await this.callGptMaker(() =>
          this.gptmaker.createTraining(owner.gptmakerAgentId, remote),
        );
      } catch (error) {
        await this.db.delete(training).where(eq(training.id, row!.id));
        // Resultado ambíguo (5xx, timeout, rede): o GPTMaker pode ter criado e só depois falhado
        // (ex.: ao processar a imagem). Sem isto o treinamento ficaria lá, sem registro aqui.
        if (error instanceof DomainError && error.code === 'GPTMAKER_UNAVAILABLE') {
          await this.discardRemoteCreated(owner, remote.type, matches);
        }
        throw error;
      }

      let gptmakerTrainingId: string | null = await this.unclaimed(created.id);
      try {
        gptmakerTrainingId ??= await this.findCreated(owner, remote.type, matches);
      } catch (error) {
        this.logger.warn(
          { trainingId: row!.id, err: error },
          'treinamento criado no GPTMaker sem id local; a sincronização completa',
        );
      }
      if (!gptmakerTrainingId) return this.view(row!);

      const [updated] = await this.db
        .update(training)
        .set({ gptmakerTrainingId })
        .where(eq(training.id, row!.id))
        .returning();
      return this.view(updated!);
    });
  }

  /**
   * Apaga do GPTMaker o treinamento que uma criação com falha deixou lá: só o que ainda não tem
   * registro local e casa exatamente com o conteúdo enviado. Melhor esforço: erro só vai ao log.
   */
  private async discardRemoteCreated(
    owner: WithGptmakerId<Agent>,
    type: GptMakerTrainingType,
    matches: (candidate: GptMakerTraining) => boolean,
  ): Promise<void> {
    try {
      const knownRows = await this.db
        .select({ id: training.gptmakerTrainingId })
        .from(training)
        .where(and(eq(training.agentId, owner.id), isNotNull(training.gptmakerTrainingId)));
      const known = new Set(knownRows.map((entry) => entry.id));
      const remote = await listRemoteTrainings(this.gptmaker, owner.gptmakerAgentId, type);
      for (const candidate of remote.filter((item) => !known.has(item.id) && matches(item))) {
        await this.gptmaker.deleteTraining(candidate.id);
        this.logger.warn(
          { remoteId: candidate.id },
          'treinamento criado no GPTMaker com falha removido de lá',
        );
      }
    } catch (error) {
      this.logger.error({ err: error }, 'não foi possível desfazer o treinamento criado com falha');
    }
  }

  private async findCreated(
    owner: WithGptmakerId<Agent>,
    type: GptMakerTrainingType,
    matches: (candidate: GptMakerTraining) => boolean,
  ): Promise<string | null> {
    const knownRows = await this.db
      .select({ id: training.gptmakerTrainingId })
      .from(training)
      .where(and(eq(training.agentId, owner.id), isNotNull(training.gptmakerTrainingId)));
    const known = new Set(knownRows.map((entry) => entry.id));

    const fresh = (await listRemoteTrainings(this.gptmaker, owner.gptmakerAgentId, type)).filter(
      (candidate) => !known.has(candidate.id),
    );
    const matched = fresh.filter(matches);
    // Conteúdo repetido (dois textos iguais) dá no mesmo: qualquer um deles serve.
    if (matched.length > 0) return matched[0]!.id;
    return fresh.length === 1 ? fresh[0]!.id : null;
  }

  /** Id devolvido pela criação, se nenhum outro registro local já o usa. */
  private async unclaimed(gptmakerTrainingId: string | null): Promise<string | null> {
    if (!gptmakerTrainingId) return null;
    const [taken] = await this.db
      .select({ id: training.id })
      .from(training)
      .where(eq(training.gptmakerTrainingId, gptmakerTrainingId));
    return taken ? null : gptmakerTrainingId;
  }

  /** Espera a vez em vez de recusar: vários uploads seguidos do mesmo agente são comuns. */
  private async withAgentLock<T>(agentId: string, fn: () => Promise<T>): Promise<T> {
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      const outcome = await this.lock.runExclusive(`training:${agentId}`, LOCK_TTL_MS, fn);
      if (outcome.ran) return outcome.result;
      if (Date.now() > deadline) {
        throw new DomainError(
          'TRAINING_BUSY',
          'Outro treinamento deste agente está sendo enviado; tente de novo em instantes',
          HttpStatus.CONFLICT,
        );
      }
      await sleep(250);
    }
  }

  /** Token só no `callbackUrl` do GPTMaker; aqui fica o hash (endpoint na tarefa 8.3). */
  private newCallback(): { url: string; hash: string } {
    const token = randomBytes(32).toString('base64url');
    return {
      url: `${this.env.API_PUBLIC_URL}/gptmaker/trainings/callback?t=${encodeURIComponent(token)}`,
      hash: hashCallbackToken(token),
    };
  }

  private async discardObject(key: string): Promise<void> {
    try {
      await this.storage.delete(key);
    } catch (error) {
      this.logger.error({ key, err: error }, 'documento ficou órfão no storage');
    }
  }

  /** Falha do GPTMaker vira erro recuperável com o `traceId` para o suporte localizar o log. */
  private async callGptMaker<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof GptMakerError)) throw error;
      const traceId = currentContext()?.traceId;
      this.logger.error(
        { traceId, operation: error.operation, kind: error.kind, err: error },
        'falha no GPTMaker',
      );
      if (error.kind === 'VALIDATION') {
        throw new DomainError(
          'GPTMAKER_REJECTED',
          'O GPTMaker recusou o treinamento. Revise o conteúdo e tente de novo',
          HttpStatus.UNPROCESSABLE_ENTITY,
          { traceId, reason: error.message },
        );
      }
      throw new DomainError(
        'GPTMAKER_UNAVAILABLE',
        'Não foi possível enviar o treinamento ao GPTMaker agora. Tente de novo em instantes',
        HttpStatus.SERVICE_UNAVAILABLE,
        { traceId },
      );
    }
  }
}

export function hashCallbackToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Corpo do callback para o log, cortado para não inflar a linha. */
function truncatedJson(payload: unknown): string {
  const json = JSON.stringify(payload ?? null) ?? 'null';
  return json.length > 2000 ? `${json.slice(0, 2000)}…` : json;
}

const REFUSALS: Record<string, string> = {
  TRAINING_ADVANCED_ONLY: 'Treinamento por site ou vídeo só no modo avançado do agente',
};

/** Treinamento gerado pela função só muda pela publicação dela (spec agent-training). */
function assertAccess(row: Training, access: ManagedAccess): void {
  if (row.managed && access.managed !== true) {
    throw new DomainError(
      'TRAINING_MANAGED_BY_FUNCTION',
      'Este treinamento vem do formulário da função do agente; altere o item por lá',
      HttpStatus.CONFLICT,
    );
  }
}

/** Treinamento expirado não é editado nem reenviado (spec training-expiration). */
function assertNotExpired(row: Training): void {
  if (row.status === 'EXPIRED') {
    throw new DomainError(
      'TRAINING_EXPIRED',
      'Este treinamento expirou e foi retirado do agente',
      HttpStatus.CONFLICT,
    );
  }
}

/** Escapa `%`, `_` e a barra invertida para a busca tratar o termo como texto literal. */
function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (char) => '\\' + char);
}

function toView(row: Training, image: TrainingImageView | null = null): TrainingView {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    managed: row.managed,
    text: row.content,
    image,
    url: row.url,
    trainingSubPages: row.trainingSubPages,
    trainingInterval: row.trainingInterval as TrainingInterval | null,
    document:
      row.type === 'DOCUMENT'
        ? {
            name: row.documentName ?? 'documento',
            mimetype: row.documentMimetype ?? 'application/octet-stream',
            sizeBytes: row.documentSizeBytes ?? 0,
          }
        : null,
    tags: row.tags,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    expiredAt: row.expiredAt?.toISOString() ?? null,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
