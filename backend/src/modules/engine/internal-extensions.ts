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
}

/** Ferramentas que o modelo pode chamar (intenções e CRM); vazio neste corte (design D7). */
export interface EngineToolbox {
  definitions(input: EngineInput): Promise<ChatTool[]>;
  run(call: ChatToolCall, input: EngineInput): Promise<ToolRunResult>;
}

export const noTools: EngineToolbox = {
  definitions: async () => [],
  run: async (call) => {
    throw new Error(`ferramenta inesperada: ${call.function.name}`);
  },
};
