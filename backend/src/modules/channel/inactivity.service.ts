import { inactivityRulesSchema, isWithinBusinessHours } from '@gptmaker/contracts';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { Counter } from 'prom-client';
import { enrichContext } from '../../shared/context/request-context';
import { metricsRegistry } from '../../shared/metrics/metrics';
import { REDIS } from '../../shared/redis/redis.module';
import { BitrixClient, BitrixError } from '../bitrix';
import { ConversationHistoryService } from '../engine';
import { HumanHandoff } from './human-handoff';
import { dialogKey } from './inbound-message';
import { dueInactivityStep, type DueInactivityStep } from './inactivity-steps';
import {
  type CandidateCursor,
  type InactivityCandidate,
  InactivityRepository,
} from './inactivity.repository';

const steps = new Counter({
  name: 'agent_inactivity_steps_total',
  help: 'Degraus de inatividade do agente executados, por ação e resultado',
  labelNames: ['action', 'outcome'],
  registers: [metricsRegistry],
});

/** Candidatos lidos por página e páginas por execução (o resto fica para a próxima varredura). */
export const INACTIVITY_PAGE_SIZE = 200;
export const INACTIVITY_MAX_PAGES = 5;
/** A marca de mensagem enviada vive um pouco mais que a janela de 24 h da contagem. */
const SENT_MARKER_TTL_SECONDS = 25 * 60 * 60;

export interface InactivityRunSummary {
  scanned: number;
  executed: number;
  skipped: number;
  failed: number;
}

type Outcome = 'sent' | 'transferred' | 'lost-claim' | 'refused' | 'retry';

export function inactivitySentKey(c: InactivityCandidate, stepNumber: number): string {
  return `channel:inactivity-sent:${c.tenantId}:${c.dialogId}:${c.lastAgentReplyAt.getTime()}:${stepNumber}`;
}

/**
 * Varredura de inatividade (spec agent-inactivity, design D1/D4–D8): acha os diálogos de agente
 * de motor interno cujo cliente parou de responder e executa o degrau vencido — enviar a mensagem
 * configurada ou transferir ao atendente. Cada degrau é reivindicado antes de agir; falha
 * transitória o devolve para a próxima varredura, e uma marca no Redis impede reenviar o texto.
 */
@Injectable()
export class InactivityService {
  private readonly logger = new Logger(InactivityService.name);

  constructor(
    private readonly repository: InactivityRepository,
    private readonly bitrix: BitrixClient,
    private readonly handoff: HumanHandoff,
    private readonly history: ConversationHistoryService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async run(now = new Date()): Promise<InactivityRunSummary> {
    const summary: InactivityRunSummary = { scanned: 0, executed: 0, skipped: 0, failed: 0 };
    let cursor: CandidateCursor | null = null;
    for (let page = 0; page < INACTIVITY_MAX_PAGES; page++) {
      const batch = await this.repository.candidates(now, INACTIVITY_PAGE_SIZE, cursor);
      for (const candidate of batch) {
        summary.scanned++;
        try {
          const outcome = await this.process(candidate, now);
          if (outcome === 'sent' || outcome === 'transferred') summary.executed++;
          else if (outcome === 'retry') summary.failed++;
          else summary.skipped++;
        } catch (error) {
          summary.failed++;
          this.logger.error(
            { err: error, tenantId: candidate.tenantId, dialogId: candidate.dialogId },
            'degrau de inatividade falhou',
          );
        }
      }
      const last = batch.at(-1);
      if (!last || batch.length < INACTIVITY_PAGE_SIZE) break;
      cursor = {
        lastAgentReplyAt: last.lastAgentReplyAt,
        tenantId: last.tenantId,
        dialogId: last.dialogId,
      };
    }
    return summary;
  }

  /** Um candidato: decide o degrau, reivindica e executa. Devolve `null` quando nada é devido. */
  private async process(c: InactivityCandidate, now: Date): Promise<Outcome | null> {
    const rules = inactivityRulesSchema.safeParse(c.rules);
    if (!rules.success) {
      this.logger.warn({ agentId: c.agentId }, 'degraus de inatividade inválidos; ignorados');
      return null;
    }
    // Fora do horário adia, sem tocar no estado: o degrau segue devido quando o horário voltar.
    if (!isWithinBusinessHours(c.businessHours, now)) return null;
    const due = dueInactivityStep({
      rules: rules.data,
      lastAgentReplyAt: c.lastAgentReplyAt,
      completedSteps: c.inactivityStep,
      now,
    });
    if (!due) return null;

    const claimed = await this.repository.claim(
      c.tenantId,
      c.dialogId,
      c.lastAgentReplyAt,
      due.number,
    );
    if (!claimed) return 'lost-claim';

    enrichContext({ tenantId: c.tenantId, agentId: c.agentId, dialogId: c.dialogId });
    let outcome: Outcome;
    try {
      outcome = await this.execute(c, due);
    } catch (error) {
      // `HumanHandoff.start` marca o diálogo como humano antes de chamar o Bitrix24: sem desfazer, a
      // falha transitória tiraria o diálogo da varredura e a transferência nunca seria retentada.
      if (due.step.action === 'TRANSFER') await this.undoHandoff(c);
      await this.repository.release(
        c.tenantId,
        c.dialogId,
        c.lastAgentReplyAt,
        due.number,
        c.inactivityStep,
      );
      steps.inc({ action: due.step.action, outcome: 'retry' });
      if (error instanceof BitrixError && error.isTransient) {
        this.logger.warn({ err: error, step: due.number }, 'degrau devolvido; falha transitória');
        return 'retry';
      }
      throw error;
    }
    steps.inc({ action: due.step.action, outcome });
    this.logger.log({ step: due.number, action: due.step.action, outcome }, 'degrau executado');
    return outcome;
  }

  private async execute(c: InactivityCandidate, due: DueInactivityStep): Promise<Outcome> {
    if (due.step.action === 'TRANSFER') {
      const started = await this.handoff.start({
        tenantId: c.tenantId,
        agentId: c.agentId,
        dialogId: c.dialogId,
        note: {
          reason: 'INACTIVITY',
          id: `inactivity:${c.lastAgentReplyAt.getTime()}:${due.number}`,
        },
      });
      return started === 'skipped' ? 'refused' : 'transferred';
    }
    return this.sendMessage(c, due.number, due.step.message);
  }

  private async undoHandoff(c: InactivityCandidate): Promise<void> {
    try {
      await this.handoff.stop({ tenantId: c.tenantId, dialogId: c.dialogId });
    } catch (error) {
      this.logger.error({ err: error }, 'não foi possível desfazer a transferência que falhou');
    }
  }

  private async sendMessage(
    c: InactivityCandidate,
    stepNumber: number,
    message: string,
  ): Promise<Outcome> {
    if (c.botId === null) {
      this.logger.warn({ agentId: c.agentId }, 'agente sem bot; mensagem de inatividade perdida');
      return 'refused';
    }
    const key = inactivitySentKey(c, stepNumber);
    // A marca vem do envio já feito numa tentativa anterior que falhou depois dele (histórico).
    if ((await this.redis.get(key)) === null) {
      try {
        await this.bitrix.call(c.installationId, 'imbot.v2.Chat.Message.send', {
          botId: c.botId,
          dialogId: c.dialogId,
          fields: { message },
        });
      } catch (error) {
        if (error instanceof BitrixError && !error.isTransient) {
          this.logger.warn({ err: error }, 'mensagem de inatividade recusada pelo Bitrix24');
          return 'refused';
        }
        throw error;
      }
      // Se o Redis falhar aqui o degrau volta e o texto sai de novo: janela estreita e aceita.
      await this.redis.set(key, '1', 'EX', SENT_MARKER_TTL_SECONDS);
    }
    await this.history.appendAssistantNotice(
      c.tenantId,
      c.agentId,
      dialogKey({ tenantId: c.tenantId, dialogId: c.dialogId }),
      message,
    );
    return 'sent';
  }
}
