import { GAP_QUESTION_MAX, GAP_QUESTION_MIN } from '@gptmaker/contracts';
import { GAP_TOOL_NAME } from '../engine';
import type { ChatTool } from '../models';

/**
 * Ferramenta interna com que o modelo registra uma pergunta que não soube responder (spec
 * agent-engine-tools, "Ferramenta de registro de lacuna"). Não age no mundo do cliente: só deixa a
 * pergunta para o motor gravar depois de salvar a resposta.
 */
export const GAP_TOOL_DEFINITION: ChatTool = {
  type: 'function',
  function: {
    name: GAP_TOOL_NAME,
    description:
      'Registra uma pergunta do cliente que você não consegue responder pelo material de consulta ' +
      'nem pelas instruções. Chame antes de responder ao cliente que não tem a informação. ' +
      'Não chame para saudação, agradecimento, mensagem sem pergunta, pedido que uma ferramenta ' +
      'atende ou pergunta já respondida nesta conversa. O cliente não vê este registro: não o mencione.',
    parameters: {
      type: 'object',
      properties: {
        pergunta: {
          type: 'string',
          description:
            'A pergunta do cliente reescrita de forma completa, para ser entendida sem o resto da ' +
            'conversa (por exemplo "Vocês entregam em Manaus?", e não "e lá?").',
        },
      },
      required: ['pergunta'],
      additionalProperties: false,
    },
  },
};

export type GapArguments = { ok: true; question: string } | { ok: false; message: string };

const INVALID = `Informe no argumento "pergunta" a pergunta do cliente, de ${GAP_QUESTION_MIN} a ${GAP_QUESTION_MAX} caracteres. Depois responda ao cliente sem mencionar este registro.`;

/** Valida os argumentos que o modelo mandou; nunca lança. */
export function parseGapArguments(raw: string): GapArguments {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw || '{}');
  } catch {
    return { ok: false, message: INVALID };
  }
  const value =
    parsed && typeof parsed === 'object' ? (parsed as { pergunta?: unknown }).pergunta : undefined;
  if (typeof value !== 'string') return { ok: false, message: INVALID };
  const question = value.replace(/\s+/g, ' ').trim();
  if (question.length < GAP_QUESTION_MIN || question.length > GAP_QUESTION_MAX) {
    return { ok: false, message: INVALID };
  }
  return { ok: true, question };
}

/** Confirmação ao modelo: curta, sem repetir a pergunta nem expor ids. */
export const GAP_REGISTERED =
  'Registrado. Agora responda ao cliente seguindo a instrução para quando falta informação, sem mencionar este registro.';
