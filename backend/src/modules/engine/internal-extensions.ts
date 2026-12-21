import type { AdminToolCallKind, AdminToolCallOutcome, GapReason } from '@gptmaker/contracts';
import type { ChatTool, ChatToolCall } from '../models';
import type { EngineInput } from './engine.types';

/**
 * Ponto de extensão do motor interno para a change `motor-intencoes-crm`. A base de conhecimento
 * (change `motor-conhecimento`) vive no módulo `knowledge`, que o motor consome pelo `index.ts`.
 */
export const ENGINE_TOOLBOX = Symbol('ENGINE_TOOLBOX');

/**
 * Resultado de uma ferramenta: o texto que volta ao modelo e se pode ser reaproveitado nas
 * mensagens seguintes. `reusable` = consulta ao CRM que terminou bem; ação (Bitrix24, API do
 * cliente) ou falha nunca vai ao histórico da sessão (spec internal-engine, "Histórico próprio"; design D4 e D5).
 */
export interface ToolRunResult {
  content: string;
  reusable: boolean;
  /**
   * Pergunta que o modelo declarou não saber responder (ferramenta `registrar_lacuna`, spec
   * agent-unanswered-questions). A ferramenta só valida: o motor grava depois de salvar a resposta,
   * quando já conhece a mensagem do agente e o resultado da busca (design D3).
   */
  gap?: { question: string };
  /** O que a janela do rastro mostra desta chamada (spec agent-response-trace); ausente em ferramentas sem rastro. */
  trace?: ToolTrace;
}

/**
 * Uma chamada de ferramenta como o rastro a guarda. Tudo em texto bruto: o motor trunca e cifra
 * antes de gravar (design D3). Nunca leva token, cabeçalho nem a URL da API do cliente.
 */
export interface ToolTrace {
  kind: AdminToolCallKind;
  /** Nulo quando o modelo chamou um nome que não existe (pode repetir texto do cliente final). */
  name: string | null;
  outcome: AdminToolCallOutcome;
  durationMs: number;
  /** Argumentos como o modelo mandou (JSON em texto). */
  args: string;
  /** O texto que voltou ao modelo. */
  output: string;
  /** Retorno estruturado das ações no Bitrix24 (tipo, resultado, ids, erro), quando houver. */
  detail: string | null;
}

/**
 * Ferramenta oferecida ao modelo. `label` é o nome com que o cliente cita a ação nas instruções
 * (nome da intenção, "Consultar cliente no CRM", nome da ferramenta no servidor MCP); só o `tool`
 * vai ao provedor. Ausente quando a ferramenta não tem nome de cliente (spec agent-engine-tools,
 * "Guia das ferramentas no prompt").
 */
export interface ToolOffer {
  tool: ChatTool;
  label?: string;
}

/** Ferramentas que o modelo pode chamar (intenções e CRM); vazio neste corte (design D7). */
export interface EngineToolbox {
  definitions(input: EngineInput): Promise<ChatTool[]>;
  /** Mesmas ferramentas de `definitions`, com o nome do cliente; sem ele o guia não é montado. */
  offers?(input: EngineInput): Promise<ToolOffer[]>;
  run(call: ChatToolCall, input: EngineInput): Promise<ToolRunResult>;
}

export const noTools: EngineToolbox = {
  definitions: async () => [],
  run: async (call) => {
    throw new Error(`ferramenta inesperada: ${call.function.name}`);
  },
};

/** Nome da ferramenta com que o modelo registra uma pergunta que não soube responder. */
export const GAP_TOOL_NAME = 'registrar_lacuna';

/** Perguntas gravadas por resposta: o resto é confirmado ao modelo mas descartado (injeção de prompt). */
export const GAP_MAX_PER_RESPONSE = 3;

/** Lacunas de uma resposta, prontas para gravar (spec agent-unanswered-questions). */
export interface GapRecord {
  tenantId: string;
  agentId: string;
  dialogId: string;
  /** Mensagem do agente em que o modelo registrou a lacuna. */
  messageId: string;
  questions: string[];
  reason: GapReason;
}

/**
 * Porta de gravação das lacunas, implementada por `knowledge-gaps` (design D3): o `engine` não
 * importa esse módulo, que depende de `training` e `agents`, para não criar ciclo.
 */
export interface GapRecorder {
  record(entry: GapRecord): Promise<void>;
}
export const ENGINE_GAP_RECORDER = Symbol('ENGINE_GAP_RECORDER');
