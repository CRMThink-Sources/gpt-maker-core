import type { KnowledgeLookupView, ResponseTraceView } from '@gptmaker/contracts';
import type { StoredTraceKnowledge, StoredTraceTool } from '../engine';
import type { TrainingLabel } from './chats.repository';

const NAME_MAX = 60;

/**
 * Como o treinamento aparece na janela do rastro: o nome do documento, só o domínio do site ou
 * vídeo (a URL inteira pode levar credenciais) ou o início do texto. Nunca o conteúdo inteiro.
 */
export function trainingName(label: TrainingLabel): string {
  if (label.type === 'DOCUMENT' && label.documentName) return label.documentName;
  if ((label.type === 'WEBSITE' || label.type === 'VIDEO') && label.url) {
    try {
      return new URL(label.url).hostname;
    } catch {
      return label.url.slice(0, NAME_MAX);
    }
  }
  const text = (label.content ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return 'Treinamento sem título';
  return text.length > NAME_MAX ? `${text.slice(0, NAME_MAX)}…` : text;
}

/** Rastro gravado + nomes resolvidos na leitura; treinamento que sumiu fica `removed`. */
export function traceView(
  messageId: string,
  stored: {
    knowledge: StoredTraceKnowledge[];
    tools: StoredTraceTool[];
    lookup: KnowledgeLookupView | null;
  },
  trainings: ReadonlyMap<string, TrainingLabel>,
): ResponseTraceView {
  return {
    messageId,
    recorded: true,
    knowledge: stored.knowledge.map((item) => {
      const label = trainings.get(item.trainingId);
      return {
        trainingId: item.trainingId,
        trainingName: label ? trainingName(label) : null,
        removed: !label,
        distance: item.distance,
        ...(item.origin ? { origin: item.origin } : {}),
        content: item.content,
        truncated: item.truncated,
      };
    }),
    tools: stored.tools.map((tool) => ({ ...tool })),
    lookup: stored.lookup,
  };
}

/** Resposta sem rastro gravado (anterior ao recurso ou já apagada): listas vazias e `recorded: false`. */
export const noTrace = (messageId: string): ResponseTraceView => ({
  messageId,
  recorded: false,
  knowledge: [],
  tools: [],
  lookup: null,
});
