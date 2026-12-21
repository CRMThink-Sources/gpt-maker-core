import type { GapReason, GapState } from '@gptmaker/contracts';
import { index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, encryptedText, timestamptz } from '../columns';
import { agent } from './agents';
import { tenant } from './tenancy';

/**
 * Pergunta que o agente de motor interno não soube responder (spec agent-unanswered-questions,
 * design D1). `question` é texto de cliente final: cifrado em repouso (`FieldCipher`), nunca em
 * log. `question_key` é o HMAC da pergunta normalizada e só serve à deduplicação por diálogo.
 * `message_id` e `training_id` são referências sem chave estrangeira: apagar o histórico ou o
 * treinamento não pode apagar nem bloquear a lacuna (o job de retenção a apaga pelo prazo).
 * Toda consulta filtra `tenant_id` e `agent_id`.
 */
export const unansweredQuestion = pgTable(
  'unanswered_question',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agent.id),
    /** Diálogo do Bitrix24 (por exemplo `chat12600`), a mesma parte de `dialog_key` depois do tenant. */
    dialogId: text('dialog_id').notNull(),
    /** Mensagem do agente em que o modelo registrou a lacuna. */
    messageId: uuid('message_id'),
    question: encryptedText('question').notNull(),
    questionKey: text('question_key').notNull(),
    reason: text('reason').$type<GapReason>().notNull(),
    state: text('state').$type<GapState>().notNull().default('PENDENTE'),
    /** Treinamento que resolveu a lacuna; sem FK de propósito. */
    trainingId: uuid('training_id'),
    createdAt: createdAt(),
    lastSeenAt: timestamptz('last_seen_at').notNull().defaultNow(),
    resolvedAt: timestamptz('resolved_at'),
  },
  (t) => [
    // Mesma pergunta no mesmo diálogo = uma lacuna só (spec "Sem lacuna duplicada").
    uniqueIndex('unanswered_question_dedup_idx').on(
      t.tenantId,
      t.agentId,
      t.dialogId,
      t.questionKey,
    ),
    // Lista da aba e contador de pendentes.
    index('unanswered_question_list_idx').on(t.tenantId, t.agentId, t.state, t.lastSeenAt),
    // Varredura do job de retenção.
    index('unanswered_question_created_idx').on(t.createdAt),
  ],
);
