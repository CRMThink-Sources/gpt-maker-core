import { HttpStatus } from '@nestjs/common';
import type { ChannelCurrentBot, ChannelHasOtherBotDetails } from '@gptmaker/contracts';
import { DomainError } from '../../shared/http/api-exception.filter';
import { BitrixError } from '../bitrix';

/** Caminho manual no Bitrix, mostrado ao cliente quando o app não consegue alterar o canal. */
export const MANUAL_PATH = 'Contact Center → Canais abertos → (canal) → Chatbot';

/** Campos do canal que o app lê (`imopenlines.config.list.get`). */
export const LINE_SELECT = ['ID', 'LINE_NAME', 'ACTIVE', 'WELCOME_BOT_ENABLE', 'WELCOME_BOT_ID'];

/** Canal aberto reduzido ao que importa para o bot de boas-vindas. */
export interface Line {
  id: number;
  name: string;
  active: boolean;
  botEnabled: boolean;
  botId: number | null;
  /** O Bitrix não devolveu os campos do bot (ex.: `list.get` ignora o `select`): ler o canal. */
  botKnown: boolean;
}

type RawLine = Record<string, unknown>;

const yes = (value: unknown): boolean => value === 'Y' || value === true || value === 'true';

/** Aceita o canal como o Bitrix devolve (campos em texto, `Y`/`N`). */
export function parseLine(raw: RawLine): Line | null {
  const id = Number(raw.ID);
  if (!Number.isInteger(id) || id <= 0) return null;
  const botKnown = 'WELCOME_BOT_ID' in raw || 'WELCOME_BOT_ENABLE' in raw;
  const botId = Number(raw.WELCOME_BOT_ID);
  return {
    id,
    name: typeof raw.LINE_NAME === 'string' && raw.LINE_NAME ? raw.LINE_NAME : `Canal ${id}`,
    active: yes(raw.ACTIVE),
    botEnabled: yes(raw.WELCOME_BOT_ENABLE),
    botId: Number.isInteger(botId) && botId > 0 ? botId : null,
    botKnown,
  };
}

/** O bot atende o canal só se está habilitado e escolhido (`ENABLE = Y` e `ID` do bot). */
export function lineBot(line: Line): number | null {
  return line.botEnabled ? line.botId : null;
}

/** Bots do app no tenant, por `botId` (texto, como em `agent_bot`). */
export type BotOwners = Map<string, { agentId: string; agentName: string }>;

export function currentBotOf(
  line: Line,
  thisBotId: number | null,
  owners: BotOwners,
): ChannelCurrentBot {
  const bot = lineBot(line);
  if (bot === null) return { kind: 'none' };
  if (bot === thisBotId) return { kind: 'this' };
  const owner = owners.get(String(bot));
  return owner
    ? { kind: 'otherAgent', agentId: owner.agentId, agentName: owner.agentName }
    : { kind: 'external' };
}

/**
 * Só os campos do bot: fila, horário, CRM e mensagens do canal ficam como estão (design D3).
 * `WELCOME_BOT_TIME` não é enviado para preservar o que o cliente já definiu no Bitrix.
 */
export function attachParams(botId: number): Record<string, string | number> {
  return {
    WELCOME_BOT_ENABLE: 'Y',
    WELCOME_BOT_ID: botId,
    WELCOME_BOT_JOIN: 'always',
    WELCOME_BOT_LEFT: 'queue',
  };
}

/** Desligar mantém o `WELCOME_BOT_ID` (religar fica direto) e só desabilita o bot. */
export function detachParams(): Record<string, string> {
  return { WELCOME_BOT_ENABLE: 'N' };
}

export function otherBotDetails(
  line: Line,
  current: Exclude<ChannelCurrentBot, { kind: 'none' } | { kind: 'this' }>,
): ChannelHasOtherBotDetails {
  return { channelName: line.name, currentBot: current };
}

const PERMISSION_CODES = new Set([
  'insufficient_scope',
  'CONFIG_WRONG_USER_PERMISSION',
  'ACCESS_DENIED',
  'user_access_error',
]);

/** Erro do Bitrix em linguagem do cliente, sem código técnico (spec: erros em linguagem do cliente). */
export function toChannelError(error: unknown): DomainError {
  if (error instanceof DomainError) return error;
  if (error instanceof BitrixError) {
    if (PERMISSION_CODES.has(error.code)) {
      return new DomainError(
        'CHANNEL_NO_PERMISSION',
        'Seu usuário não pode alterar canais no Bitrix24. Peça a um administrador ou faça pelo caminho manual.',
        HttpStatus.FORBIDDEN,
        { manualPath: MANUAL_PATH },
      );
    }
    if (error.kind === 'NOT_FOUND' || error.code === 'CONFIG_NOT_FOUND') {
      return new DomainError(
        'CHANNEL_NOT_FOUND',
        'Esse canal não existe mais no Bitrix24. Atualize a lista e escolha outro.',
        HttpStatus.NOT_FOUND,
      );
    }
    return new DomainError(
      'CHANNEL_UNAVAILABLE',
      'Não conseguimos falar com o Bitrix24 agora. Tente de novo em instantes.',
      HttpStatus.BAD_GATEWAY,
    );
  }
  throw error;
}
