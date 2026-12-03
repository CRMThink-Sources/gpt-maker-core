import { z } from 'zod';
import { type Locale, localeSchema } from './locale';

/**
 * Campanhas de notificação do backoffice (spec backoffice-broadcast-notifications): o operador
 * escreve o texto por idioma, escolhe os portais (filtro e/ou à mão), confirma e dispara.
 */

export const BROADCAST_MESSAGE_MAX = 1000;
export const BROADCAST_TENANTS_MAX = 500;
export const BROADCAST_TITLE_MAX = 120;

export const BROADCAST_SUBSCRIPTION_STATUSES = [
  'trialing',
  'active',
  'past_due',
  'cancelled',
  'trial_expired',
] as const;

/** Texto opcional: vazio ou só espaços vira ausente. */
const optionalMessage = z
  .string()
  .trim()
  .max(BROADCAST_MESSAGE_MAX, `Use no máximo ${BROADCAST_MESSAGE_MAX} caracteres`)
  .optional()
  .transform((value) => value || undefined);

export const broadcastMessagesSchema = z.object({
  'pt-BR': z
    .string()
    .trim()
    .min(1, 'O texto em português é obrigatório')
    .max(BROADCAST_MESSAGE_MAX, `Use no máximo ${BROADCAST_MESSAGE_MAX} caracteres`),
  en: optionalMessage,
  es: optionalMessage,
});
export type BroadcastMessagesInput = z.infer<typeof broadcastMessagesSchema>;

/**
 * Filtros do público, combinados com E lógico e sempre restritos a portais `ACTIVE`. Campo
 * ausente = não filtra por ele.
 */
export const broadcastAudienceFilterSchema = z.object({
  /** Portal sem registro de assinatura (nunca recebeu trial nem plano). */
  trialNotActivated: z.boolean().optional(),
  /** Instalado há pelo menos N dias (evita pegar instalação recente ou evento atrasado). */
  installedAtLeastDays: z.number().int().min(0).max(3650).optional(),
  subscriptionStatus: z.array(z.enum(BROADCAST_SUBSCRIPTION_STATUSES)).min(1).optional(),
  zeroBalance: z.boolean().optional(),
  noActiveAgent: z.boolean().optional(),
  /** Sem mensagens há N dias (ou nunca). */
  noMessagesForDays: z.number().int().min(1).max(3650).optional(),
  locales: z.array(localeSchema).min(1).optional(),
});
export type BroadcastAudienceFilter = z.infer<typeof broadcastAudienceFilterSchema>;

export const previewBroadcastAudienceSchema = z.object({ filter: broadcastAudienceFilterSchema });
export type PreviewBroadcastAudienceInput = z.infer<typeof previewBroadcastAudienceSchema>;

export const createBroadcastSchema = z.object({
  /** Gerada pela tela por tentativa de envio: repetir a chave não cria outra campanha. */
  idempotencyKey: z.uuid(),
  /** Interno: não é enviado ao cliente. */
  title: z.string().trim().min(1, 'Informe o título').max(BROADCAST_TITLE_MAX),
  messages: broadcastMessagesSchema,
  /** Lista final confirmada pela tela (o operador pode ter ajustado a do filtro). */
  tenantIds: z
    .array(z.uuid())
    .min(1, 'Escolha ao menos um portal')
    .max(BROADCAST_TENANTS_MAX, `No máximo ${BROADCAST_TENANTS_MAX} portais por campanha`)
    .transform((ids) => [...new Set(ids)]),
  audienceMode: z.enum(['FILTER', 'MANUAL']),
  /** Filtro de partida, só para registro; o envio usa `tenantIds`. */
  audienceFilter: broadcastAudienceFilterSchema.optional(),
});
export type CreateBroadcastInput = z.infer<typeof createBroadcastSchema>;

export interface BroadcastAudienceRow {
  id: string;
  domain: string;
  tenantCode: string;
  locale: Locale;
  installedAt: string;
  /** `null`: sem registro de assinatura. */
  subscriptionStatus: (typeof BROADCAST_SUBSCRIPTION_STATUSES)[number] | null;
}

export interface BroadcastAudiencePreview {
  total: number;
  tenants: BroadcastAudienceRow[];
}

export interface BroadcastTotals {
  sent: number;
  pending: number;
  failed: number;
}

export interface BroadcastView {
  id: string;
  title: string;
  messages: { 'pt-BR': string; en?: string; es?: string };
  audienceMode: 'FILTER' | 'MANUAL';
  audienceFilter: BroadcastAudienceFilter | null;
  tenantCount: number;
  createdBy: string;
  createdByName: string | null;
  createdAt: string;
  totals: BroadcastTotals;
}

export interface BroadcastTenantStatus {
  tenantId: string;
  domain: string;
  tenantCode: string;
  status: 'PENDING' | 'SENT' | 'FAILED';
  attempts: number;
  lastError: string | null;
  sentAt: string | null;
}

export interface BroadcastDetail extends BroadcastView {
  tenants: BroadcastTenantStatus[];
}
