import { DEAL_SITUATIONS, type DealSituation } from '../crm-tools';
import type { ChatTool } from '../models';

/**
 * Ferramentas de CRM oferecidas ao motor interno (design D6 de `motor-intencoes-crm`): as mesmas
 * da intenção de sistema e do MCP, com os mesmos nomes. As de agenda ficam de fora. O nome é fixo
 * (sem o sufixo das intenções), então uma intenção do cliente nunca o repete.
 */
export const CRM_TOOL_NAMES = [
  'consultar_cliente',
  'negocios_do_cliente',
  'etapas_do_funil',
] as const;
export type CrmToolName = (typeof CRM_TOOL_NAMES)[number];

/** Nome da intenção de sistema que o texto das funções cita para identificar o cliente. */
export const CRM_LOOKUP_LABEL = 'Consultar cliente no CRM';

export function isCrmToolName(name: string): name is CrmToolName {
  return (CRM_TOOL_NAMES as readonly string[]).includes(name);
}

export const CRM_TOOL_DEFINITIONS: ChatTool[] = [
  {
    type: 'function',
    function: {
      name: 'consultar_cliente',
      description:
        'Identifica no CRM o cliente desta conversa e devolve seus dados, os negócios em andamento ' +
        'e a referência do cliente para as outras ferramentas. Na primeira mensagem da conversa o ' +
        'sistema já a executa: se o resultado já está na conversa, não chame de novo. Use quando ' +
        'precisar de dados do cliente e ainda não os tiver. Não recebe argumentos: o cliente é o ' +
        'da conversa.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'negocios_do_cliente',
      description:
        'Lista os negócios do cliente no CRM (até 10, do mais recente para o mais antigo), com ' +
        'funil, etapa, situação e valor. Use para histórico, compras anteriores, negócios ganhos ' +
        'ou perdidos. Precisa da referência do cliente devolvida por "consultar_cliente"; sem ela, ' +
        'consulte o cliente primeiro.',
      parameters: {
        type: 'object',
        properties: {
          cliente: {
            type: 'string',
            description: 'Referência do cliente, exatamente como veio em "consultar_cliente"',
          },
          situacao: {
            type: 'string',
            enum: [...DEAL_SITUATIONS],
            description: 'em_andamento, ganhos, perdidos ou todos (padrão: todos)',
          },
        },
        required: ['cliente'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'etapas_do_funil',
      description:
        'Mostra os funis de venda da empresa e as etapas de cada um, na ordem, com a situação ' +
        '(em andamento, ganha, perdida). Use para explicar ao cliente em que ponto do processo ele ' +
        'está e quais são os próximos passos.',
      parameters: {
        type: 'object',
        properties: {
          funil: { type: 'string', description: 'Nome do funil; sem ele, todos os funis' },
        },
        additionalProperties: false,
      },
    },
  },
];

export type CrmArguments =
  | { ok: true; cliente?: string; situacao?: DealSituation; funil?: string }
  | { ok: false; message: string };

/** Argumentos do modelo para as ferramentas de CRM; erro vira texto para ele corrigir a chamada. */
export function parseCrmArguments(name: CrmToolName, raw: string): CrmArguments {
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

  if (name === 'negocios_do_cliente') {
    if (typeof given.cliente !== 'string' || !given.cliente.trim()) {
      return {
        ok: false,
        message:
          'Informe "cliente" com a referência devolvida por "consultar_cliente" e chame de novo.',
      };
    }
    const situacao = given.situacao;
    if (situacao !== undefined && situacao !== null) {
      if (!DEAL_SITUATIONS.includes(situacao as DealSituation)) {
        return {
          ok: false,
          message: `"situacao" deve ser ${DEAL_SITUATIONS.join(', ')}. Corrija e chame de novo.`,
        };
      }
      return { ok: true, cliente: given.cliente.trim(), situacao: situacao as DealSituation };
    }
    return { ok: true, cliente: given.cliente.trim() };
  }
  if (name === 'etapas_do_funil') {
    return typeof given.funil === 'string' && given.funil.trim()
      ? { ok: true, funil: given.funil.trim() }
      : { ok: true };
  }
  return { ok: true };
}
