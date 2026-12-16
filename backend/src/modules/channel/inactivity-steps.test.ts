import type { InactivityRules } from '@gptmaker/contracts';
import { describe, expect, it } from 'vitest';
import { dueInactivityStep } from './inactivity-steps';

const rules: InactivityRules = [
  { afterMinutes: 10, action: 'SEND_MESSAGE', message: 'Ainda está por aí?' },
  { afterMinutes: 30, action: 'TRANSFER' },
];
const replyAt = new Date('2026-03-02T10:00:00Z');
const at = (minutes: number) => new Date(replyAt.getTime() + minutes * 60_000);

const due = (
  minutes: number,
  completedSteps = 0,
  overrides: Partial<{ rules: InactivityRules }> = {},
) =>
  dueInactivityStep({
    rules: overrides.rules ?? rules,
    lastAgentReplyAt: replyAt,
    completedSteps,
    now: at(minutes),
  });

describe('dueInactivityStep', () => {
  it.each([
    ['antes do primeiro prazo', 9, 0, null],
    ['no instante do primeiro prazo', 10, 0, 1],
    ['entre os prazos', 20, 1, null],
    ['no instante do segundo prazo, medido da resposta', 30, 1, 2],
    ['depois de tudo cumprido', 90, 2, null],
    ['primeiro já cumprido não repete', 15, 1, null],
  ])('%s', (_nome, minutes, completed, expected) => {
    expect(due(minutes, completed)?.number ?? null).toBe(expected);
  });

  it('com vários vencidos executa só o de maior prazo', () => {
    expect(due(45, 0)).toMatchObject({ number: 2, step: { action: 'TRANSFER' } });
  });

  it('devolve o degrau com a ação e o texto configurados', () => {
    expect(due(10, 0)).toEqual({ number: 1, step: rules[0] });
  });

  it('passadas 24 horas da resposta nada dispara', () => {
    expect(due(24 * 60 + 1, 0)).toBeNull();
    expect(due(24 * 60, 0)?.number).toBe(2);
  });

  it('relógio anterior à resposta não dispara', () => {
    expect(due(-5, 0)).toBeNull();
  });
});
