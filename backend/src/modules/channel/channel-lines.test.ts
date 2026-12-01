import { describe, expect, it } from 'vitest';
import { DomainError } from '../../shared/http/api-exception.filter';
import { BitrixError } from '../bitrix';
import {
  attachParams,
  type BotOwners,
  currentBotOf,
  detachParams,
  type Line,
  lineBot,
  parseLine,
  toChannelError,
} from './channel-lines';

const line = (patch: Partial<Line> = {}): Line => ({
  id: 7,
  name: 'WhatsApp Vendas',
  active: true,
  botEnabled: true,
  botId: 55,
  botKnown: true,
  ...patch,
});

describe('parseLine', () => {
  it('lê o canal como o Bitrix devolve (campos em texto)', () => {
    expect(
      parseLine({
        ID: '15',
        LINE_NAME: 'VIP',
        ACTIVE: 'Y',
        WELCOME_BOT_ENABLE: 'Y',
        WELCOME_BOT_ID: '597',
      }),
    ).toEqual({ id: 15, name: 'VIP', active: true, botEnabled: true, botId: 597, botKnown: true });
  });

  it('sem os campos do bot marca botKnown=false', () => {
    expect(parseLine({ ID: '3', LINE_NAME: 'X', ACTIVE: 'N' })).toMatchObject({
      active: false,
      botKnown: false,
      botId: null,
    });
  });

  it('bot 0 significa sem bot e nome vazio vira "Canal N"', () => {
    expect(
      parseLine({ ID: 4, LINE_NAME: '', WELCOME_BOT_ID: '0', WELCOME_BOT_ENABLE: 'N' }),
    ).toMatchObject({
      name: 'Canal 4',
      botId: null,
    });
  });

  it('descarta item sem id válido', () => {
    expect(parseLine({ LINE_NAME: 'sem id' })).toBeNull();
  });
});

describe('lineBot e currentBotOf', () => {
  const owners: BotOwners = new Map([['99', { agentId: 'a2', agentName: 'Suporte' }]]);

  it.each([
    ['bot desabilitado', line({ botEnabled: false }), { kind: 'none' }],
    ['sem bot', line({ botId: null }), { kind: 'none' }],
    ['este agente', line({ botId: 55 }), { kind: 'this' }],
    [
      'outro agente do app',
      line({ botId: 99 }),
      { kind: 'otherAgent', agentId: 'a2', agentName: 'Suporte' },
    ],
    ['bot de fora do app', line({ botId: 123 }), { kind: 'external' }],
  ])('%s', (_nome, canal, esperado) => {
    expect(currentBotOf(canal, 55, owners)).toEqual(esperado);
  });

  it('bot desabilitado não conta como atendendo', () => {
    expect(lineBot(line({ botEnabled: false }))).toBeNull();
  });
});

describe('payloads de ligar e desligar', () => {
  it('ligar envia só os campos do bot (sem tocar fila, horário ou CRM)', () => {
    expect(attachParams(55)).toEqual({
      WELCOME_BOT_ENABLE: 'Y',
      WELCOME_BOT_ID: 55,
      WELCOME_BOT_JOIN: 'always',
      WELCOME_BOT_LEFT: 'queue',
    });
  });

  it('desligar só desabilita o bot', () => {
    expect(detachParams()).toEqual({ WELCOME_BOT_ENABLE: 'N' });
  });
});

describe('toChannelError', () => {
  const bitrix = (code: string, kind: BitrixError['kind'] = 'API_ERROR') =>
    new BitrixError(kind, 'imopenlines.config.update', code, 'detalhe técnico');

  it.each(['insufficient_scope', 'CONFIG_WRONG_USER_PERMISSION', 'ACCESS_DENIED'])(
    '%s vira CHANNEL_NO_PERMISSION com o caminho manual',
    (code) => {
      const error = toChannelError(bitrix(code));
      expect(error.code).toBe('CHANNEL_NO_PERMISSION');
      expect(error.getStatus()).toBe(403);
      expect(error.details).toHaveProperty('manualPath');
    },
  );

  it('indisponibilidade vira CHANNEL_UNAVAILABLE sem expor o código técnico', () => {
    const error = toChannelError(bitrix('HTTP_503', 'UNAVAILABLE'));
    expect(error.code).toBe('CHANNEL_UNAVAILABLE');
    expect(error.message).not.toMatch(/HTTP_503|imopenlines|detalhe técnico/);
  });

  it('mantém DomainError e repassa erro desconhecido', () => {
    const own = new DomainError('CHANNEL_NOT_FOUND', 'x');
    expect(toChannelError(own)).toBe(own);
    expect(() => toChannelError(new Error('bug'))).toThrow('bug');
  });
});
