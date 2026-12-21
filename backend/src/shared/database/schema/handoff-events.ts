import type { HandoffReasonCode } from '@gptmaker/contracts';
import { index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt } from '../columns';
import { agent } from './agents';
import { tenant } from './tenancy';

/**
 * Transferência para humano registrada para o painel de resultados do agente (spec
 * `agent-results-panel`). Guarda só o motivo (código) e ids: nenhum dado pessoal nem texto de
 * conversa. `ref` é o id da transferência (`note.id`) e, com o diálogo, deduplica o registro
 * (o insert de `HandoffEvents` usa `ON CONFLICT DO NOTHING`). Toda consulta filtra `tenant_id` e `agent_id`.
 */
export const handoffEvent = pgTable(
  'handoff_event',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agent.id),
    /** Diálogo do Bitrix24 (por exemplo `chat12600`). */
    dialogId: text('dialog_id').notNull(),
    reason: text('reason').$type<HandoffReasonCode>().notNull(),
    /** Id da transferência (`note.id`); com tenant e diálogo, identifica o evento. */
    ref: text('ref').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('handoff_event_ref_uq').on(t.tenantId, t.dialogId, t.ref),
    // Consultas agregadas do painel por agente e período.
    index('handoff_event_agent_idx').on(t.tenantId, t.agentId, t.createdAt),
  ],
);
