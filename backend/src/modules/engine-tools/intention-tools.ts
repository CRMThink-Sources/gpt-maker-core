import { intentionJsonName, type IntentionFieldType } from '@gptmaker/contracts';
import type { agentIntention } from '../../shared/database/schema/index';
import type { ChatTool } from '../models';

type IntentionRow = typeof agentIntention.$inferSelect;
type IntentionField = IntentionRow['fields'][number];

/** Limite do provedor de chat para o nome de uma ferramenta: `^[a-zA-Z0-9_-]{1,64}$`. */
const SLUG_MAX = 40;
const ID_SUFFIX = 6;

/**
 * Nome da ferramenta de uma intenção (design D2 de `motor-intencoes-crm`): o texto do nome, sem
 * acento, e o início do id para nunca colidir entre intenções de nome parecido. Só serve para o
 * modelo escolher; a execução resolve o nome entre as intenções do próprio agente.
 */
export function intentionToolName(intention: Pick<IntentionRow, 'id' | 'name'>): string {
  const slug =
    intentionJsonName(intention.name).slice(0, SLUG_MAX).replace(/_+$/, '') || 'intencao';
  return `${slug}_${intention.id.replaceAll('-', '').slice(0, ID_SUFFIX)}`;
}

const JSON_TYPE: Record<IntentionFieldType, { type: string; format?: string }> = {
  STRING: { type: 'string' },
  NUMBER: { type: 'number' },
  BOOLEAN: { type: 'boolean' },
  DATE: { type: 'string', format: 'date' },
  DATE_TIME: { type: 'string', format: 'date-time' },
  URL: { type: 'string', format: 'uri' },
};

/** Ferramenta do modelo para uma intenção: `whenToUse` descreve, os campos viram parâmetros (D3). */
export function intentionToolDefinition(intention: IntentionRow): ChatTool {
  const properties: Record<string, unknown> = {};
  for (const field of intention.fields) {
    properties[field.jsonName] = {
      ...JSON_TYPE[field.type],
      description: field.description.trim() || field.name,
    };
  }
  return {
    type: 'function',
    function: {
      name: intentionToolName(intention),
      description: intention.whenToUse,
      parameters: {
        type: 'object',
        properties,
        required: intention.fields.filter((field) => field.required).map((field) => field.jsonName),
        additionalProperties: false,
      },
    },
  };
}

export type ParsedArguments =
  { ok: true; fields: Record<string, string> } | { ok: false; message: string };

/**
 * Confere os argumentos que o modelo mandou contra os campos da intenção. Devolve os campos como
 * texto, no formato que a execução já usa (campo opcional ausente vira vazio) ou, se algo estiver
 * errado, um texto em português dizendo o que corrigir para o modelo chamar de novo.
 */
export function parseIntentionArguments(
  intention: Pick<IntentionRow, 'fields'>,
  raw: string,
): ParsedArguments {
  let parsed: unknown;
  try {
    parsed = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return {
      ok: false,
      message: 'Os argumentos não são um JSON válido. Chame a ferramenta de novo.',
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, message: 'Os argumentos devem ser um objeto com os campos pedidos.' };
  }
  const given = parsed as Record<string, unknown>;

  // Antes de tudo: com marcação de chamada no valor, o modelo juntou duas chamadas numa só e a
  // execução seguiria com lixo (e sem a segunda ferramenta). Devolve ao modelo para refazer.
  const leaked = intention.fields.filter((field) =>
    hasToolMarkup(given[field.jsonName], intention.fields),
  );
  if (leaked.length) {
    return {
      ok: false,
      message:
        `${leaked.map((field) => field.jsonName).join(', ')} contém marcação de chamada de ` +
        'ferramenta (tags como <invoke> ou <parameter>). Chame cada ferramenta separadamente, ' +
        'com um objeto JSON em que cada campo tenha só o seu texto, e chame de novo.',
    };
  }

  const fields: Record<string, string> = {};
  const problems: string[] = [];
  for (const field of intention.fields) {
    const value = given[field.jsonName];
    const empty =
      value === undefined || value === null || (typeof value === 'string' && !value.trim());
    if (empty) {
      fields[field.jsonName] = '';
      if (field.required) problems.push(`${field.jsonName} (obrigatório)`);
      continue;
    }
    const normalized = normalize(field, value);
    if (normalized === null) problems.push(`${field.jsonName} (${EXPECTED[field.type]})`);
    else fields[field.jsonName] = normalized;
  }
  if (problems.length) {
    return {
      ok: false,
      message: `Corrija estes campos e chame a ferramenta de novo: ${problems.join(', ')}.`,
    };
  }
  return { ok: true, fields };
}

/** Tags do formato de chamada de ferramenta que o modelo escreve no texto em vez de usar `tool_calls`. */
const TOOL_MARKUP = /<\/?(?:antml:)?(?:invoke|parameter|function_calls|function_results)\b/i;

/**
 * O valor traz marcação de chamada de ferramenta: as tags do formato do modelo ou a tag de abertura
 * ou fechamento de algum campo da própria intenção (`</nome>`). Texto comum com `<` (`a < b`,
 * `<3`, e-mail entre sinais) não conta.
 */
function hasToolMarkup(value: unknown, fields: IntentionField[]): boolean {
  if (typeof value !== 'string' || !value.includes('<')) return false;
  if (TOOL_MARKUP.test(value)) return true;
  return fields.some((field) => {
    const name = field.jsonName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`</?${name}\\s*>`, 'i').test(value);
  });
}

const EXPECTED: Record<IntentionFieldType, string> = {
  STRING: 'deve ser texto',
  NUMBER: 'deve ser número',
  BOOLEAN: 'deve ser verdadeiro ou falso',
  DATE: 'deve ser uma data AAAA-MM-DD',
  DATE_TIME: 'deve ser data e hora, como 2026-12-31T14:30:00',
  URL: 'deve ser um endereço http ou https',
};

function normalize(field: IntentionField, value: unknown): string | null {
  switch (field.type) {
    case 'STRING':
      return typeof value === 'string' ? value.trim() : null;
    case 'NUMBER':
      return typeof value === 'number' && Number.isFinite(value) ? String(value) : null;
    case 'BOOLEAN':
      return typeof value === 'boolean' ? String(value) : null;
    case 'DATE':
      return typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) &&
        !Number.isNaN(Date.parse(value.trim()))
        ? value.trim()
        : null;
    case 'DATE_TIME':
      return typeof value === 'string' && value.trim() && !Number.isNaN(Date.parse(value.trim()))
        ? value.trim()
        : null;
    case 'URL':
      return typeof value === 'string' && isHttpUrl(value.trim()) ? value.trim() : null;
  }
}

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}
