import { z } from 'zod';

/**
 * Perguntas que o agente de motor interno não soube responder (spec agent-unanswered-questions):
 * servidas ao portal na aba Lacunas. O texto da pergunta é dado de cliente final.
 */
export const GAP_STATES = ['PENDENTE', 'RESOLVIDA', 'IGNORADA'] as const;
export type GapState = (typeof GAP_STATES)[number];

/**
 * Motivo calculado pelo sistema a partir da busca na base daquela resposta, nunca declarado pelo
 * modelo: `SEM_CONTEUDO` = nenhum trecho utilizável; `BUSCA_FRACA` = a busca trouxe trechos e o
 * modelo, ainda assim, registrou a lacuna.
 */
export const GAP_REASONS = ['SEM_CONTEUDO', 'BUSCA_FRACA'] as const;
export type GapReason = (typeof GAP_REASONS)[number];

/** Tamanho da pergunta que o modelo registra (depois de aparada). */
export const GAP_QUESTION_MIN = 3;
export const GAP_QUESTION_MAX = 500;

export const GAPS_DEFAULT_LIMIT = 30;
export const GAPS_MAX_LIMIT = 100;
/** Teto de lacunas decifradas em memória para a busca por texto (a pergunta é cifrada em repouso). */
export const GAPS_SEARCH_CAP = 500;

/** Filtro de estado; `TODAS` não filtra. */
export const gapListQuerySchema = z.object({
  state: z.enum([...GAP_STATES, 'TODAS']).default('PENDENTE'),
  q: z.string().trim().min(1).max(200).optional(),
  /** Cursor opaco: a tela só o devolve como veio em `nextCursor`. */
  cursor: z.string().min(1).max(300).optional(),
  limit: z.coerce.number().int().min(1).max(GAPS_MAX_LIMIT).default(GAPS_DEFAULT_LIMIT),
});
export type GapListQuery = z.infer<typeof gapListQuerySchema>;

/** Resolver a lacuna ligando-a ao treinamento de texto já criado pelo modal. */
export const resolveGapSchema = z.object({
  trainingId: z.string().uuid(),
});
export type ResolveGapInput = z.infer<typeof resolveGapSchema>;

export interface AgentGapView {
  id: string;
  question: string;
  reason: GapReason;
  state: GapState;
  /** Diálogo de origem, para "Ver conversa". */
  dialogId: string;
  /** Falso quando o histórico do diálogo já foi apagado pela retenção: sem link para a conversa. */
  dialogAvailable: boolean;
  /** Última vez em que o modelo registrou esta pergunta neste diálogo. */
  lastSeenAt: string;
  createdAt: string;
  resolvedAt: string | null;
  /** Treinamento que resolveu a lacuna; nulo se ainda pendente ou se foi removido depois. */
  trainingId: string | null;
}

/**
 * Se o modelo está registrando lacunas para este agente: `ACTIVE`; `MODEL_WITHOUT_TOOLS` quando o
 * modelo está gravado como sem suporte a ferramentas; `DISABLED` com a chave do ambiente desligada.
 */
export const GAP_RECORDING_STATES = ['ACTIVE', 'MODEL_WITHOUT_TOOLS', 'DISABLED'] as const;
export type GapRecordingState = (typeof GAP_RECORDING_STATES)[number];

export interface AgentGapListView {
  recording: GapRecordingState;
  /** Dias que as lacunas são guardadas (o mesmo prazo do histórico): depois disso são apagadas. */
  retentionDays: number;
  items: AgentGapView[];
  nextCursor: string | null;
  /** Lacunas pendentes do agente (independe do filtro da lista): vai no contador da aba. */
  pendingCount: number;
  /** A busca olhou só as lacunas mais recentes (`GAPS_SEARCH_CAP`); pode haver mais antigas. */
  searchCapped: boolean;
}
