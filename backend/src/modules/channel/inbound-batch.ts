import { attachmentFileIds } from './message-attachments';
import type { InboundMessage } from './inbound-message';

/**
 * Junção das mensagens seguidas do cliente (spec inbound-message-batching, design D3/D4). Lógica
 * pura: o Redis e a fila ficam no `InboundBatcher`.
 */

/** Mensagem na lista do diálogo, com o número de sequência que o aviso de fechamento cita. */
export interface BatchItem {
  seq: number;
  message: InboundMessage;
}

/** Cabeçalho `x-batch` do aviso: `seq` da mensagem que o agendou e tentativas de fechamento. */
export interface BatchNotice {
  seq: number;
  attempt: number;
}

export type FlushDecision = 'ignore' | 'flush';

/**
 * Fecha o lote só no último aviso (o das mensagens que ficaram quietas). Aviso de mensagem que já
 * não é a última é ignorado, a menos que o lote tenha chegado ao teto: aí fecha com o que há.
 */
export function decideFlush(input: {
  notice: BatchNotice;
  items: readonly BatchItem[];
  now: number;
  maxMs: number;
}): FlushDecision {
  const first = input.items[0];
  const last = input.items[input.items.length - 1];
  if (!first || !last) return 'ignore';
  if (last.seq === input.notice.seq) return 'flush';
  const age = input.now - new Date(first.message.receivedAt).getTime();
  return age >= input.maxMs ? 'flush' : 'ignore';
}

/**
 * Uma mensagem só para o agente: textos não vazios na ordem de chegada, um por linha; `messageId`
 * da última (deduplicação, resposta guardada e marcador de envio são por `messageIdOf`); os anexos
 * de todas as mensagens, na ordem (spec agent-media-understanding); demais campos da última; `receivedAt` da primeira (quando o cliente começou a escrever).
 */
export function mergeInboundMessages(messages: readonly InboundMessage[]): InboundMessage {
  const first = messages[0];
  const last = messages[messages.length - 1];
  if (!first || !last) throw new Error('lote sem mensagens');
  if (messages.length === 1) return last;
  const fileIds = [...new Set(messages.flatMap((item) => attachmentFileIds(item.params)))];
  return {
    ...last,
    text: messages
      .map((item) => item.text.trim())
      .filter((text) => text !== '')
      .join('\n'),
    params: fileIds.length ? { ...(last.params as object), FILE_ID: fileIds } : last.params,
    receivedAt: first.receivedAt,
  };
}

export function serializeNotice(notice: BatchNotice): string {
  return JSON.stringify(notice);
}

/** `null` para cabeçalho ausente ou fora do formato (a mensagem segue o caminho normal). */
export function parseNotice(header: unknown): BatchNotice | null {
  const raw = Buffer.isBuffer(header) ? header.toString('utf8') : header;
  if (typeof raw !== 'string') return null;
  try {
    const value = JSON.parse(raw) as Partial<BatchNotice>;
    if (Number.isInteger(value.seq) && Number.isInteger(value.attempt)) {
      return { seq: value.seq!, attempt: value.attempt! };
    }
  } catch {
    // Cabeçalho que não é JSON: tratado como ausente.
  }
  return null;
}
