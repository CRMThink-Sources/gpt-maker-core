import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  AgentGapListView,
  AgentGapView,
  GapListQuery,
  GapRecordingState,
} from '@gptmaker/contracts';
import { GAPS_SEARCH_CAP } from '@gptmaker/contracts';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { DomainError } from '../../shared/http/api-exception.filter';
import type { GapRecord, GapRecorder } from '../engine';
import { engineOf, lacksTools } from '../models';
import { recordGapWriteFailure } from './gap-metrics';
import { KnowledgeGapsRepository, type GapListRow, type GapRow } from './knowledge-gaps.repository';
import { normalizeQuestion, QuestionKeys } from './question-key';

const agentNotFound = () =>
  new DomainError('AGENT_NOT_FOUND', 'Agente não encontrado.', HttpStatus.NOT_FOUND);
const gapNotFound = () =>
  new DomainError('GAP_NOT_FOUND', 'Lacuna não encontrada.', HttpStatus.NOT_FOUND);
const trainingNotFound = () =>
  new DomainError('TRAINING_NOT_FOUND', 'Treinamento não encontrado.', HttpStatus.NOT_FOUND);
const alreadyResolved = () =>
  new DomainError('GAP_ALREADY_RESOLVED', 'A lacuna já foi resolvida.', HttpStatus.CONFLICT);

const encodeOffset = (offset: number) => Buffer.from(String(offset)).toString('base64url');

function decodeOffset(raw: string | undefined): number {
  if (!raw) return 0;
  const value = Number(Buffer.from(raw, 'base64url').toString('utf8'));
  return Number.isInteger(value) && value > 0 ? value : 0;
}

/**
 * Lacunas do agente de motor interno (spec agent-unanswered-questions): grava o que o modelo
 * registrou e serve a aba do portal. Faz também o papel de `GapRecorder` do motor (design D3).
 * Agente de outro tenant ou de motor GPTMaker responde 404, sem dizer qual.
 */
@Injectable()
export class KnowledgeGapsService implements GapRecorder {
  private readonly keys: QuestionKeys;

  constructor(
    private readonly repository: KnowledgeGapsRepository,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.keys = QuestionKeys.fromBase64Key(env.DATA_ENCRYPTION_KEY);
  }

  /**
   * Grava as perguntas de uma resposta. Quem chama (o motor) não espera e só registra em log que
   * falhou, sem texto; aqui conta a falha na métrica e deixa o erro subir.
   */
  async record(entry: GapRecord): Promise<void> {
    // Cada pergunta é gravada isolada: a falha de uma não perde as outras e conta uma vez cada.
    let failure: unknown;
    for (const question of entry.questions) {
      const questionKey = this.keys.of(entry.tenantId, question);
      if (!questionKey) continue;
      try {
        await this.repository.upsert({
          tenantId: entry.tenantId,
          agentId: entry.agentId,
          dialogId: entry.dialogId,
          messageId: entry.messageId,
          question,
          questionKey,
          reason: entry.reason,
        });
      } catch (error) {
        recordGapWriteFailure();
        failure ??= error;
      }
    }
    if (failure) throw failure;
  }

  async list(tenantId: string, agentId: string, query: GapListQuery): Promise<AgentGapListView> {
    const recording = await this.access(tenantId, agentId);
    const pendingCount = await this.repository.pendingCount(tenantId, agentId);

    if (query.q) {
      const needle = normalizeQuestion(query.q);
      const window = await this.repository.window(
        tenantId,
        agentId,
        query.state,
        GAPS_SEARCH_CAP + 1,
      );
      const capped = window.length > GAPS_SEARCH_CAP;
      const matches = window
        .slice(0, GAPS_SEARCH_CAP)
        .filter((row) => normalizeQuestion(row.question).includes(needle));
      const offset = decodeOffset(query.cursor);
      const page = matches.slice(offset, offset + query.limit);
      const more = offset + query.limit < matches.length;
      return {
        recording,
        retentionDays: this.env.ENGINE_HISTORY_RETENTION_DAYS,
        items: await this.present(tenantId, agentId, page),
        nextCursor: more ? encodeOffset(offset + query.limit) : null,
        pendingCount,
        searchCapped: capped,
      };
    }

    const page = await this.repository.list(
      tenantId,
      agentId,
      query.state,
      query.limit,
      query.cursor,
    );
    return {
      recording,
      retentionDays: this.env.ENGINE_HISTORY_RETENTION_DAYS,
      items: await this.present(tenantId, agentId, page.items),
      nextCursor: page.nextCursor,
      pendingCount,
      searchCapped: false,
    };
  }

  /** Tira a lacuna da lista de pendentes. Já ignorada é idempotente; resolvida não se ignora. */
  async ignore(tenantId: string, agentId: string, id: string): Promise<AgentGapView> {
    await this.access(tenantId, agentId);
    const row = await this.mustFind(tenantId, agentId, id);
    if (row.state === 'RESOLVIDA') throw alreadyResolved();
    if (row.state === 'IGNORADA') return this.one(tenantId, agentId, row);
    const updated = await this.repository.transition(tenantId, agentId, id, ['PENDENTE'], {
      state: 'IGNORADA',
    });
    return this.one(tenantId, agentId, updated ?? (await this.mustFind(tenantId, agentId, id)));
  }

  /** Volta a lacuna ignorada para pendente. */
  async reopen(tenantId: string, agentId: string, id: string): Promise<AgentGapView> {
    await this.access(tenantId, agentId);
    const row = await this.mustFind(tenantId, agentId, id);
    if (row.state === 'RESOLVIDA') throw alreadyResolved();
    if (row.state === 'PENDENTE') return this.one(tenantId, agentId, row);
    const updated = await this.repository.transition(tenantId, agentId, id, ['IGNORADA'], {
      state: 'PENDENTE',
    });
    return this.one(tenantId, agentId, updated ?? (await this.mustFind(tenantId, agentId, id)));
  }

  /**
   * Liga a lacuna ao treinamento de texto que a resolveu. O treinamento é criado antes, pelo mesmo
   * caminho da aba Treinamentos; aqui só se confere que é do mesmo tenant e agente. Repetir com o
   * mesmo treinamento é idempotente (design D7).
   */
  async resolve(
    tenantId: string,
    agentId: string,
    id: string,
    trainingId: string,
  ): Promise<AgentGapView> {
    await this.access(tenantId, agentId);
    const row = await this.mustFind(tenantId, agentId, id);
    if (!(await this.repository.isTextTraining(tenantId, agentId, trainingId))) {
      throw trainingNotFound();
    }
    if (row.state === 'RESOLVIDA') {
      if (row.trainingId === trainingId) return this.one(tenantId, agentId, row);
      throw alreadyResolved();
    }
    const updated = await this.repository.transition(
      tenantId,
      agentId,
      id,
      ['PENDENTE', 'IGNORADA'],
      { state: 'RESOLVIDA', trainingId, resolvedAt: new Date() },
    );
    if (updated) return this.one(tenantId, agentId, updated);
    // Perdeu a corrida: se quem ganhou usou o mesmo treinamento, o resultado é o mesmo.
    const current = await this.mustFind(tenantId, agentId, id);
    if (current.state === 'RESOLVIDA' && current.trainingId === trainingId) {
      return this.one(tenantId, agentId, current);
    }
    throw alreadyResolved();
  }

  /** Confere que o agente é do tenant e de motor interno; devolve se o registro está ativo para ele. */
  private async access(tenantId: string, agentId: string): Promise<GapRecordingState> {
    const found = await this.repository.findAgent(tenantId, agentId);
    if (!found || !found.provider || engineOf({ provider: found.provider }) !== 'internal') {
      throw agentNotFound();
    }
    if (!this.env.ENGINE_GAP_TOOL_ENABLED) return 'DISABLED';
    return lacksTools({ supportsTools: found.supportsTools }) ? 'MODEL_WITHOUT_TOOLS' : 'ACTIVE';
  }

  private async mustFind(tenantId: string, agentId: string, id: string): Promise<GapRow> {
    const row = await this.repository.find(tenantId, agentId, id);
    if (!row) throw gapNotFound();
    return row;
  }

  private async one(tenantId: string, agentId: string, row: GapRow): Promise<AgentGapView> {
    const [view] = await this.present(tenantId, agentId, [row]);
    return view!;
  }

  /** Monta as linhas da tela: confere de uma vez quais conversas e treinamentos ainda existem. */
  private async present(
    tenantId: string,
    agentId: string,
    rows: Array<GapRow | GapListRow>,
  ): Promise<AgentGapView[]> {
    const [dialogs, trainings] = await Promise.all([
      this.repository.existingDialogs(tenantId, agentId, [
        ...new Set(rows.map((row) => row.dialogId)),
      ]),
      this.repository.existingTrainings(
        tenantId,
        agentId,
        rows.flatMap((row) => (row.trainingId ? [row.trainingId] : [])),
      ),
    ]);
    return rows.map((row) => ({
      id: row.id,
      question: row.question,
      reason: row.reason,
      state: row.state,
      dialogId: row.dialogId,
      dialogAvailable: dialogs.has(row.dialogId),
      lastSeenAt: row.lastSeenAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
      trainingId: row.trainingId && trainings.has(row.trainingId) ? row.trainingId : null,
    }));
  }
}
