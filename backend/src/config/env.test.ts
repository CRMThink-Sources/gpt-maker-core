import { describe, expect, it } from 'vitest';
import { loadEnv } from './env';

const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  RABBITMQ_URL: 'amqp://u:p@localhost:5672',
  DATA_ENCRYPTION_KEY: 'a2V5',
  GPTMAKER_API_TOKEN: 'token',
  GPTMAKER_WORKSPACE_ID: 'ws',
  APP_CODE: 'crmthink.thinkflow',
  PLATFORM_URL: 'https://platform.exemplo.com.br',
  PLATFORM_API_KEY: 'key',
  PLATFORM_WEBHOOK_SECRETS: 's1',
  STORAGE_ENDPOINT: 'http://localhost:8333',
  STORAGE_ACCESS_KEY: 'k',
  STORAGE_SECRET_KEY: 's',
};

describe('loadEnv', () => {
  it('aplica padrões', () => {
    const env = loadEnv(base);
    expect(env.APP_ROLE).toBe('api');
    expect(env.PORT).toBe(3001);
    expect(env.LOG_PRETTY).toBe(false);
  });

  it('converte tipos', () => {
    const env = loadEnv({ ...base, APP_ROLE: 'worker', PORT: '8080', LOG_PRETTY: 'true' });
    expect(env).toMatchObject({ APP_ROLE: 'worker', PORT: 8080, LOG_PRETTY: true });
  });

  it('junção de mensagens: padrões, desligar e teto menor que a janela', () => {
    expect(loadEnv(base)).toMatchObject({
      CHANNEL_DEBOUNCE_MS: 3000,
      CHANNEL_DEBOUNCE_MAX_MS: 10_000,
    });
    expect(loadEnv({ ...base, CHANNEL_DEBOUNCE_MS: '0' }).CHANNEL_DEBOUNCE_MS).toBe(0);
    expect(() =>
      loadEnv({ ...base, CHANNEL_DEBOUNCE_MS: '8000', CHANNEL_DEBOUNCE_MAX_MS: '5000' }),
    ).toThrow(/CHANNEL_DEBOUNCE_MAX_MS/);
  });

  it('ferramentas do CRM desligadas por padrão', () => {
    expect(loadEnv(base)).toMatchObject({
      CRM_TOOLS_ENABLED: false,
      CRM_TOOLS_RATE_PER_MINUTE: 60,
    });
    expect(
      loadEnv({ ...base, CRM_TOOLS_ENABLED: 'true', CRM_TOOLS_RATE_PER_MINUTE: '30' }),
    ).toMatchObject({ CRM_TOOLS_ENABLED: true, CRM_TOOLS_RATE_PER_MINUTE: 30 });
  });

  it('revisão por IA: padrões e sem chave da CRMThink', () => {
    expect(loadEnv(base)).toMatchObject({
      VIBECODE_BASE_URL: 'https://vibecode.bitrix24.com',
      VIBECODE_REVIEW_MODEL: 'bitrix/bitrixgpt-5.5',
      VIBECODE_PLATFORM_RPM: 200,
      VIBECODE_TIMEOUT_MS: 60_000,
      REVIEW_CREDITS_PER_FIELD: 2,
    });
    expect(loadEnv(base).VIBECODE_PLATFORM_API_KEY).toBeUndefined();
    // `VIBECODE_PLATFORM_API_KEY=` no .env conta como ausente.
    expect(loadEnv({ ...base, VIBECODE_PLATFORM_API_KEY: '  ' }).VIBECODE_PLATFORM_API_KEY).toBe(
      undefined,
    );
  });

  it('análise de resposta: padrões e valores explícitos', () => {
    expect(loadEnv(base)).toMatchObject({
      RESPONSE_ANALYSIS_MODEL: 'anthropic/claude-sonnet-4.5',
      RESPONSE_ANALYSIS_CREDITS: 5,
      RESPONSE_ANALYSIS_TENANT_PER_HOUR: 20,
      RESPONSE_ANALYSIS_PLATFORM_RPM: 30,
    });
    expect(
      loadEnv({ ...base, RESPONSE_ANALYSIS_CREDITS: '0', RESPONSE_ANALYSIS_MODEL: ' x/y ' }),
    ).toMatchObject({ RESPONSE_ANALYSIS_CREDITS: 0, RESPONSE_ANALYSIS_MODEL: 'x/y' });
  });

  it('análise de alucinação: sem preço próprio, vazio e valor explícito', () => {
    expect(loadEnv(base).HALLUCINATION_CREDITS_PER_ANALYSIS).toBeUndefined();
    // Vazio no .env conta como ausente: nunca vira 0 (de graça).
    expect(
      loadEnv({ ...base, HALLUCINATION_CREDITS_PER_ANALYSIS: '  ' })
        .HALLUCINATION_CREDITS_PER_ANALYSIS,
    ).toBeUndefined();
    expect(
      loadEnv({ ...base, HALLUCINATION_CREDITS_PER_ANALYSIS: '5' })
        .HALLUCINATION_CREDITS_PER_ANALYSIS,
    ).toBe(5);
    expect(
      loadEnv({ ...base, HALLUCINATION_CREDITS_PER_ANALYSIS: '0' })
        .HALLUCINATION_CREDITS_PER_ANALYSIS,
    ).toBe(0);
    expect(() => loadEnv({ ...base, HALLUCINATION_CREDITS_PER_ANALYSIS: '-1' })).toThrow(
      /HALLUCINATION_CREDITS_PER_ANALYSIS/,
    );
  });

  it('revisão por IA: lê as variáveis', () => {
    expect(
      loadEnv({
        ...base,
        VIBECODE_PLATFORM_API_KEY: ' vibe_api_abc ',
        VIBECODE_PLATFORM_RPM: '10',
        VIBECODE_REVIEW_MODEL: 'bitrix/outro',
        REVIEW_CREDITS_PER_FIELD: '0',
      }),
    ).toMatchObject({
      VIBECODE_PLATFORM_API_KEY: 'vibe_api_abc',
      VIBECODE_PLATFORM_RPM: 10,
      VIBECODE_REVIEW_MODEL: 'bitrix/outro',
      REVIEW_CREDITS_PER_FIELD: 0,
    });
    expect(() => loadEnv({ ...base, VIBECODE_PLATFORM_RPM: '0' })).toThrow(/VIBECODE_PLATFORM_RPM/);
    expect(() => loadEnv({ ...base, REVIEW_CREDITS_PER_FIELD: '-1' })).toThrow(
      /REVIEW_CREDITS_PER_FIELD/,
    );
  });

  it('revisão por IA: a chave da CRMThink só vale com o interruptor ligado (padrão desligado)', () => {
    expect(loadEnv(base).VIBECODE_PLATFORM_FALLBACK).toBe(false);
    expect(
      loadEnv({ ...base, VIBECODE_PLATFORM_FALLBACK: 'true' }).VIBECODE_PLATFORM_FALLBACK,
    ).toBe(true);
    expect(loadEnv({ ...base, VIBECODE_PLATFORM_FALLBACK: '1' }).VIBECODE_PLATFORM_FALLBACK).toBe(
      true,
    );
    expect(() => loadEnv({ ...base, VIBECODE_PLATFORM_FALLBACK: 'talvez' })).toThrow(
      /VIBECODE_PLATFORM_FALLBACK/,
    );
  });

  it('lista variáveis ausentes', () => {
    expect(() => loadEnv({})).toThrow(/DATABASE_URL/);
  });

  it('separa os segredos de webhook da plataforma (rotação)', () => {
    expect(
      loadEnv({ ...base, PLATFORM_WEBHOOK_SECRETS: 'novo, antigo' }).PLATFORM_WEBHOOK_SECRETS,
    ).toEqual(['novo', 'antigo']);
    expect(() => loadEnv({ ...base, PLATFORM_WEBHOOK_SECRETS: ' , ' })).toThrow(
      /PLATFORM_WEBHOOK_SECRETS/,
    );
  });

  it('recusa papel desconhecido', () => {
    expect(() => loadEnv({ ...base, APP_ROLE: 'cron' })).toThrow(/APP_ROLE/);
  });

  it('STORAGE_KEY_PREFIX: aceita ambiente, normaliza barras e recusa o que não é caminho', () => {
    expect(loadEnv(base).STORAGE_KEY_PREFIX).toBeUndefined();
    expect(loadEnv({ ...base, STORAGE_KEY_PREFIX: 'staging' }).STORAGE_KEY_PREFIX).toBe('staging');
    expect(loadEnv({ ...base, STORAGE_KEY_PREFIX: '/production/' }).STORAGE_KEY_PREFIX).toBe(
      'production',
    );
    expect(loadEnv({ ...base, STORAGE_KEY_PREFIX: 'envs/staging' }).STORAGE_KEY_PREFIX).toBe(
      'envs/staging',
    );
    // Vazio (variável presente sem valor) equivale a sem prefixo.
    expect(loadEnv({ ...base, STORAGE_KEY_PREFIX: '' }).STORAGE_KEY_PREFIX).toBe('');
    expect(() => loadEnv({ ...base, STORAGE_KEY_PREFIX: 'a b' })).toThrow(/STORAGE_KEY_PREFIX/);
    expect(() => loadEnv({ ...base, STORAGE_KEY_PREFIX: '../x' })).toThrow(/STORAGE_KEY_PREFIX/);
  });

  describe('motor interno', () => {
    it('vem desligado, sem chave, com retenção de 90 dias e limites padrão', () => {
      const env = loadEnv(base);
      expect(env.INTERNAL_ENGINE_ENABLED).toBe(false);
      expect(env.HANDOFF_NOTE_ENABLED).toBe(false);
      expect(env.ENGINE_GAP_TOOL_ENABLED).toBe(false);
      expect(loadEnv({ ...base, ENGINE_GAP_TOOL_ENABLED: 'true' }).ENGINE_GAP_TOOL_ENABLED).toBe(
        true,
      );
      expect(env.HANDOFF_NOTE_MODEL).toBe('anthropic/claude-haiku-5.5');
      expect(env.OPENROUTER_API_KEY).toBeUndefined();
      expect(env.ENGINE_HISTORY_RETENTION_DAYS).toBe(90);
      expect(env.ENGINE_TOOL_CALL_RETENTION_DAYS).toBe(30);
      expect(env.ENGINE_MAX_TOOL_ROUNDS).toBe(5);
      expect(env.ENGINE_DAILY_LIMIT_PER_AGENT).toBe(1000);
      expect(env.ENGINE_DAILY_LIMIT_PER_TENANT).toBe(5000);
    });

    it('conteúdo das chamadas ao modelo: desligado e com 7 dias por padrão', () => {
      const env = loadEnv(base);
      expect(env.ENGINE_CALL_PAYLOAD_ENABLED).toBe(false);
      expect(env.ENGINE_CALL_PAYLOAD_RETENTION_DAYS).toBe(7);
      const on = loadEnv({
        ...base,
        ENGINE_CALL_PAYLOAD_ENABLED: 'true',
        ENGINE_CALL_PAYLOAD_RETENTION_DAYS: '3',
      });
      expect(on.ENGINE_CALL_PAYLOAD_ENABLED).toBe(true);
      expect(on.ENGINE_CALL_PAYLOAD_RETENTION_DAYS).toBe(3);
    });

    it('lê o prazo de retenção dos registros de ferramenta', () => {
      expect(
        loadEnv({ ...base, ENGINE_TOOL_CALL_RETENTION_DAYS: '7' }).ENGINE_TOOL_CALL_RETENTION_DAYS,
      ).toBe(7);
    });

    it('liga o motor e lê a chave', () => {
      const env = loadEnv({
        ...base,
        INTERNAL_ENGINE_ENABLED: 'true',
        OPENROUTER_API_KEY: ' sk-or-teste ',
      });
      expect(env.INTERNAL_ENGINE_ENABLED).toBe(true);
      expect(env.OPENROUTER_API_KEY).toBe('sk-or-teste');
    });

    it('chave vazia (linha em branco no .env) vale como ausente', () => {
      expect(loadEnv({ ...base, OPENROUTER_API_KEY: '' }).OPENROUTER_API_KEY).toBeUndefined();
    });

    it.each([
      ['retenção zero', { ENGINE_HISTORY_RETENTION_DAYS: '0' }],
      ['retenção das ferramentas zero', { ENGINE_TOOL_CALL_RETENTION_DAYS: '0' }],
      ['retenção do conteúdo zero', { ENGINE_CALL_PAYLOAD_RETENTION_DAYS: '0' }],
      ['ciclos negativos', { ENGINE_MAX_TOOL_ROUNDS: '-1' }],
      ['limite diário fracionado', { ENGINE_DAILY_LIMIT_PER_AGENT: '1.5' }],
      ['booleano inválido', { INTERNAL_ENGINE_ENABLED: 'sim' }],
      ['motor ligado sem chave', { INTERNAL_ENGINE_ENABLED: 'true' }],
      [
        'motor ligado com chave vazia',
        { INTERNAL_ENGINE_ENABLED: 'true', OPENROUTER_API_KEY: ' ' },
      ],
    ])('recusa %s', (_nome, extra) => {
      expect(() => loadEnv({ ...base, ...extra })).toThrow();
    });
  });
});
