import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type {
  AgentChannelOptions,
  AgentChannelState,
  AgentChannelStatusMap,
  ChannelOption,
} from '@gptmaker/contracts';
import { DomainError } from '../../shared/http/api-exception.filter';
import { BitrixClient, BitrixError } from '../bitrix';
import type { AppSession } from '../tenancy';
import { type ChannelAgent, ChannelAgents } from './channel-agents';
import {
  attachParams,
  currentBotOf,
  detachParams,
  type Line,
  LINE_SELECT,
  lineBot,
  MANUAL_PATH,
  otherBotDetails,
  parseLine,
  toChannelError,
} from './channel-lines';
import { ChatbotService } from './chatbot.service';

/** Lista de canais por tenant, curta o bastante para refletir o Bitrix e poupar os 2 req/s do portal. */
const CACHE_TTL_MS = 30_000;
const LIST_LIMIT = 200;
const MAX_PAGES = 10;

/**
 * Liga e desliga o agente nos canais abertos do portal (spec agent-channel-activation). O Bitrix
 * é a fonte da verdade: nada do vínculo é guardado aqui, só o `botId` do agente (`agent_bot`).
 * Ligar altera apenas os campos do bot de boas-vindas do canal e confere o resultado relendo-o.
 */
@Injectable()
export class ChannelActivationService {
  private readonly logger = new Logger(ChannelActivationService.name);
  private readonly cache = new Map<string, { at: number; lines: Line[] }>();

  /** Relógio trocado nos testes. */
  now: () => number = () => Date.now();

  constructor(
    private readonly bitrix: BitrixClient,
    private readonly agents: ChannelAgents,
    private readonly chatbots: ChatbotService,
  ) {}

  async state(session: AppSession, agentId: string): Promise<AgentChannelState> {
    const row = await this.requireAgent(session, agentId);
    if (row.botId === null) return { status: 'unavailable', reason: 'BOT_NOT_READY' };
    try {
      const lines = await this.lines(session);
      const channels = attendedBy(lines, row.botId);
      return channels.length ? { status: 'attending', channels } : { status: 'none' };
    } catch (error) {
      return unavailable(error);
    }
  }

  async options(session: AppSession, agentId: string): Promise<AgentChannelOptions> {
    const row = await this.requireAgent(session, agentId);
    try {
      const owners = ChannelAgents.owners(await this.agents.list(session.tenantId));
      const lines = await this.lines(session, true);
      const channels: ChannelOption[] = lines.map((line) => ({
        id: line.id,
        name: line.name,
        active: line.active,
        currentBot: currentBotOf(line, row.botId, owners),
      }));
      return { channels };
    } catch (error) {
      throw toChannelError(error);
    }
  }

  /** Estado de todos os agentes do tenant com uma única consulta ao Bitrix (lista de agentes). */
  async statusMap(session: AppSession): Promise<AgentChannelStatusMap> {
    const rows = await this.agents.list(session.tenantId);
    const map: AgentChannelStatusMap = {};
    try {
      const lines = await this.lines(session);
      for (const row of rows) {
        map[row.id] =
          row.botId !== null && attendedBy(lines, row.botId).length ? 'attending' : 'none';
      }
    } catch (error) {
      const status = unavailable(error).status;
      for (const row of rows) map[row.id] = status;
    }
    return map;
  }

  async attach(
    session: AppSession,
    agentId: string,
    lineId: number,
    replace: boolean,
  ): Promise<AgentChannelState> {
    let row = await this.requireAgent(session, agentId);
    if (row.status !== 'ACTIVE') {
      throw new DomainError(
        'CHANNEL_AGENT_INACTIVE',
        'Ative o agente antes de colocá-lo para atender num canal.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    row = await this.ensureBot(session, row);
    const botId = row.botId!;
    try {
      const line = await this.line(session, lineId);
      const owners = ChannelAgents.owners(await this.agents.list(session.tenantId));
      const current = currentBotOf(line, botId, owners);
      if (current.kind === 'otherAgent' || current.kind === 'external') {
        if (!replace) {
          throw new DomainError(
            'CHANNEL_HAS_OTHER_BOT',
            'Esse canal já é atendido por outro agente. Confirme para substituí-lo.',
            HttpStatus.CONFLICT,
            otherBotDetails(line, current),
          );
        }
      }
      if (current.kind !== 'this') {
        await this.update(session, lineId, attachParams(botId));
        this.invalidate(session);
        const confirmed = await this.line(session, lineId);
        if (lineBot(confirmed) !== botId) throw notConfirmed();
        this.logger.log(
          { tenantId: session.tenantId, agentId, lineId, action: 'attach' },
          'agente ligado ao canal',
        );
      }
      return await this.state(session, agentId);
    } catch (error) {
      throw toChannelError(error);
    }
  }

  async detach(session: AppSession, agentId: string, lineId: number): Promise<AgentChannelState> {
    const row = await this.requireAgent(session, agentId);
    try {
      const line = await this.line(session, lineId);
      if (row.botId === null || lineBot(line) !== row.botId) {
        throw new DomainError(
          'CHANNEL_NOT_ATTACHED',
          'Esse agente não está atendendo nesse canal.',
          HttpStatus.CONFLICT,
        );
      }
      await this.update(session, lineId, detachParams());
      this.invalidate(session);
      const confirmed = await this.line(session, lineId);
      if (lineBot(confirmed) === row.botId) throw notConfirmed();
      this.logger.log(
        { tenantId: session.tenantId, agentId, lineId, action: 'detach' },
        'agente desligado do canal',
      );
      return await this.state(session, agentId);
    } catch (error) {
      throw toChannelError(error);
    }
  }

  /** Agente do tenant da sessão; outro tenant ou removido responde 404. */
  private async requireAgent(session: AppSession, agentId: string): Promise<ChannelAgent> {
    const row = await this.agents.find(session.tenantId, agentId);
    if (!row) throw new DomainError('NOT_FOUND', 'Agente não encontrado', HttpStatus.NOT_FOUND);
    return row;
  }

  /** Agente recém-criado pode ainda não ter o chatbot no portal: registra agora ou pede paciência. */
  private async ensureBot(session: AppSession, row: ChannelAgent): Promise<ChannelAgent> {
    if (row.botId !== null) return row;
    try {
      await this.chatbots.syncAgent(row.id);
    } catch (error) {
      this.logger.warn({ agentId: row.id, err: error }, 'chatbot não registrado ao ligar o canal');
    }
    const fresh = await this.agents.find(session.tenantId, row.id);
    if (!fresh || fresh.botId === null) {
      throw new DomainError(
        'CHANNEL_BOT_NOT_READY',
        'Ainda estamos preparando o agente no Bitrix24. Tente de novo em instantes.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return fresh;
  }

  private async lines(session: AppSession, fresh = false): Promise<Line[]> {
    const cached = this.cache.get(session.tenantId);
    if (!fresh && cached && this.now() - cached.at < CACHE_TTL_MS) return cached.lines;
    // Portais reais passam de 100 canais e o Bitrix limita a página em 200: pagina até acabar.
    const parsed: Line[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const { result } = await this.bitrix.call<unknown>(
        session.installationId,
        'imopenlines.config.list.get',
        {
          PARAMS: {
            select: LINE_SELECT,
            order: { ID: 'ASC' },
            limit: LIST_LIMIT,
            offset: page * LIST_LIMIT,
          },
        },
      );
      const items = Array.isArray(result) ? result : [];
      for (const raw of items) {
        const line = parseLine(raw as Record<string, unknown>);
        if (line) parsed.push(line);
      }
      if (items.length < LIST_LIMIT) break;
    }
    const lines = await this.completeBotFields(session, parsed);
    this.cache.set(session.tenantId, { at: this.now(), lines });
    return lines;
  }

  /** Se o `list.get` ignorou o `select` do bot, lê os canais um a um (em `batch`). */
  private async completeBotFields(session: AppSession, lines: Line[]): Promise<Line[]> {
    const missing = lines.filter((line) => !line.botKnown);
    if (!missing.length) return lines;
    const { results } = await this.bitrix.batch(
      session.installationId,
      Object.fromEntries(
        missing.map((line) => [
          `l${line.id}`,
          { method: 'imopenlines.config.get', params: { CONFIG_ID: line.id } },
        ]),
      ),
    );
    return lines.map((line) => {
      const raw = results[`l${line.id}`];
      const full = raw && typeof raw === 'object' ? parseLine({ ID: line.id, ...raw }) : null;
      return full ? { ...full, name: line.name, active: line.active } : line;
    });
  }

  /** Leitura fresca de um canal; inexistente ⇒ 404 `CHANNEL_NOT_FOUND`. */
  private async line(session: AppSession, lineId: number): Promise<Line> {
    const { result } = await this.bitrix.call<unknown>(
      session.installationId,
      'imopenlines.config.get',
      { CONFIG_ID: lineId },
    );
    const line =
      result && typeof result === 'object'
        ? parseLine({ ID: lineId, ...(result as Record<string, unknown>) })
        : null;
    if (!line) {
      throw new DomainError(
        'CHANNEL_NOT_FOUND',
        'Esse canal não existe mais no Bitrix24. Atualize a lista e escolha outro.',
        HttpStatus.NOT_FOUND,
      );
    }
    return line;
  }

  private async update(
    session: AppSession,
    lineId: number,
    params: Record<string, string | number>,
  ): Promise<void> {
    const { result } = await this.bitrix.call<unknown>(
      session.installationId,
      'imopenlines.config.update',
      { CONFIG_ID: lineId, PARAMS: params },
    );
    if (result === false) {
      throw new DomainError(
        'CHANNEL_NOT_FOUND',
        'Esse canal não existe mais no Bitrix24. Atualize a lista e escolha outro.',
        HttpStatus.NOT_FOUND,
      );
    }
  }

  private invalidate(session: AppSession): void {
    this.cache.delete(session.tenantId);
  }
}

function attendedBy(lines: Line[], botId: number): { id: number; name: string }[] {
  return lines.filter((line) => lineBot(line) === botId).map(({ id, name }) => ({ id, name }));
}

function unavailable(error: unknown): Extract<AgentChannelState, { status: 'unavailable' }> {
  if (!(error instanceof BitrixError)) throw error;
  const denied = toChannelError(error).code === 'CHANNEL_NO_PERMISSION';
  return { status: 'unavailable', reason: denied ? 'NO_PERMISSION' : 'BITRIX_UNAVAILABLE' };
}

function notConfirmed(): DomainError {
  return new DomainError(
    'CHANNEL_NOT_CONFIRMED',
    'Não foi possível confirmar a alteração no canal. Confira no Bitrix24 ou use o caminho manual.',
    HttpStatus.BAD_GATEWAY,
    { manualPath: MANUAL_PATH },
  );
}
