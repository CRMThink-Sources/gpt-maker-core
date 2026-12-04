import { describe, expect, it } from 'vitest';
import {
  applyReplySettings,
  buildSystemPrompt,
  formatNow,
  settingRules,
  type PromptAgent,
} from './internal-prompt';

const agent = (over: Partial<PromptAgent> = {}): PromptAgent => ({
  name: 'Bruna',
  type: 'SUPPORT',
  communicationType: 'NORMAL',
  behavior: 'Seja objetiva.',
  jobName: 'Loja Exemplo',
  jobSite: 'https://exemplo.com.br',
  jobDescription: 'Roupas femininas',
  settings: {},
  ...over,
});

// 04/12/2026 18:30 UTC = 15:30 em São Paulo (UTC-3).
const NOW = new Date('2026-12-04T18:30:00Z');

describe('buildSystemPrompt', () => {
  it('monta identidade, empresa, tom, comportamento e data no fuso do agente', () => {
    const prompt = buildSystemPrompt(agent({ settings: { timezone: 'America/Sao_Paulo' } }), NOW);
    expect(prompt).toContain(
      'Você é Bruna, atendente de suporte ao cliente da empresa Loja Exemplo',
    );
    expect(prompt).toContain('Sobre a empresa: Roupas femininas');
    expect(prompt).toContain('Site: https://exemplo.com.br');
    expect(prompt).toContain('tom cordial');
    expect(prompt).toContain('Instruções de comportamento:\nSeja objetiva.');
    expect(prompt).toContain('15:30');
    expect(prompt).toContain('04/12/2026');
  });

  it('o fuso do agente muda a hora do prompt', () => {
    const prompt = buildSystemPrompt(agent({ settings: { timezone: 'America/Manaus' } }), NOW);
    expect(prompt).toContain('14:30');
  });

  it.each([
    ['FORMAL', 'tom formal'],
    ['NORMAL', 'tom cordial'],
    ['RELAXED', 'tom descontraído'],
  ] as const)('tom %s', (communicationType, trecho) => {
    expect(buildSystemPrompt(agent({ communicationType }), NOW)).toContain(trecho);
  });

  it.each([
    ['SUPPORT', 'atendente de suporte'],
    ['SALE', 'atendente de vendas'],
    ['PERSONAL', 'assistente pessoal'],
  ] as const)('tipo %s', (type, trecho) => {
    expect(buildSystemPrompt(agent({ type }), NOW)).toContain(trecho);
  });

  it('campos vazios não deixam rastro', () => {
    const prompt = buildSystemPrompt(
      agent({ behavior: null, jobName: null, jobSite: null, jobDescription: null }),
      NOW,
    );
    expect(prompt).toContain('Você é Bruna, atendente de suporte ao cliente. ');
    expect(prompt).not.toContain('Site:');
    expect(prompt).not.toContain('Sobre a empresa');
    expect(prompt).not.toContain('Instruções de comportamento');
    expect(prompt).not.toContain('Regras:');
  });
});

describe('settingRules', () => {
  it.each([
    [{ enabledEmoji: true }, 'emojis com moderação'],
    [{ enabledEmoji: false }, 'Não use emojis'],
    [{ limitSubjects: true }, 'somente sobre os assuntos'],
    [{ splitMessages: true }, 'mensagens curtas'],
  ] as const)('%j ⇒ regra no prompt', (settings, trecho) => {
    expect(settingRules(settings).join(' ')).toContain(trecho);
  });

  it('settings omitidas ou desligadas não geram regra', () => {
    expect(settingRules({})).toEqual([]);
    expect(settingRules({ limitSubjects: false, splitMessages: false })).toEqual([]);
  });
});

describe('applyReplySettings', () => {
  it('assinatura ligada: prefixa o nome do agente', () => {
    expect(applyReplySettings('Olá!', { name: 'Bruna', settings: { signMessages: true } })).toBe(
      '*Bruna:*\nOlá!',
    );
  });

  it('assinatura desligada ou ausente: texto como veio, sem espaços nas pontas', () => {
    expect(applyReplySettings('  Olá!  ', { name: 'Bruna', settings: {} })).toBe('Olá!');
  });

  it('texto vazio não vira só assinatura', () => {
    expect(applyReplySettings('  ', { name: 'Bruna', settings: { signMessages: true } })).toBe('');
  });
});

describe('formatNow', () => {
  it('fuso inválido cai no padrão sem lançar', () => {
    expect(formatNow(NOW, 'Marte/Olimpo')).toContain('America/Sao_Paulo');
  });
});
