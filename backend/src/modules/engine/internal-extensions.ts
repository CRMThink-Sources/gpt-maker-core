import type { ChatTool, ChatToolCall } from '../models';
import type { EngineInput } from './engine.types';

/** Injeção dos pontos de extensão do motor interno (changes `motor-conhecimento` e `motor-intencoes-crm`). */
export const KNOWLEDGE_PROVIDER = Symbol('KNOWLEDGE_PROVIDER');
export const ENGINE_TOOLBOX = Symbol('ENGINE_TOOLBOX');

/** Trechos da base de conhecimento que entram no prompt; vazio neste corte (design D7). */
export interface KnowledgeProvider {
  snippets(input: EngineInput): Promise<string[]>;
}

/** Ferramentas que o modelo pode chamar (intenções e CRM); vazio neste corte (design D7). */
export interface EngineToolbox {
  definitions(input: EngineInput): Promise<ChatTool[]>;
  run(call: ChatToolCall, input: EngineInput): Promise<string>;
}

export const noKnowledge: KnowledgeProvider = { snippets: async () => [] };
export const noTools: EngineToolbox = {
  definitions: async () => [],
  run: async (call) => {
    throw new Error(`ferramenta inesperada: ${call.function.name}`);
  },
};
