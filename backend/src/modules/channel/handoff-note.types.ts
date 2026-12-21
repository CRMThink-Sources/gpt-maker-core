import type { HandoffReasonCode } from '@gptmaker/contracts';
import type { InboundMessage } from './inbound-message';

/** Motivo da transferência: o mesmo código do contrato (painel de resultados). */
export type HandoffReason = HandoffReasonCode;

export interface HandoffNoteRequest {
  reason: HandoffReason;
  /** Identifica a transferência: a retentativa repete o id, uma nova transferência não. */
  id: string;
  /** Mensagem que provocou a transferência. */
  text?: string;
  contactName?: string;
}

export interface HandoffNoteJob extends HandoffNoteRequest {
  tenantId: string;
  agentId: string;
  dialogId: string;
}

/** Pedido de nota de uma transferência provocada por uma mensagem do contato. */
export function noteFor(message: InboundMessage, reason: HandoffReason): HandoffNoteRequest {
  return {
    reason,
    id: `msg:${message.messageId}`,
    text: message.text,
    contactName: message.user?.name,
  };
}
