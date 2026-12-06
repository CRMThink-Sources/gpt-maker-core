import type { ChatTool, ChatToolCall } from '../models';
import type { EngineInput } from './engine.types';

/**
 * Ponto de extensão do motor interno para a change `motor-intencoes-crm`. A base de conhecimento
 * (change `motor-conhecimento`) vive no módulo `knowledge`, que o motor consome pelo `index.ts`.
 */
export const ENGINE_TOOLBOX = Symbol('ENGINE_TOOLBOX');

/** Ferramentas que o modelo pode chamar (intenções e CRM); vazio neste corte (design D7). */
export interface EngineToolbox {
  definitions(input: EngineInput): Promise<ChatTool[]>;
  run(call: ChatToolCall, input: EngineInput): Promise<string>;
}

export const noTools: EngineToolbox = {
  definitions: async () => [],
  run: async (call) => {
    throw new Error(`ferramenta inesperada: ${call.function.name}`);
  },
};
