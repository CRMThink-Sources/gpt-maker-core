import type { Locale } from '@gptmaker/contracts';
import type { HandoffSummary, HandoffTranscript } from '../engine';
import type { HandoffReason } from './handoff-note.types';

/** Mensagens do contato citadas na nota sem IA, e o tamanho de cada uma (design D4). */
const FALLBACK_MESSAGES = 3;
const FALLBACK_MESSAGE_CHARS = 300;

interface Labels {
  title: string;
  contact: string;
  unknown: string;
  wants: string;
  done: string;
  pending: string;
  lastMessages: string;
  tools: string;
  reason: string;
  reasons: Record<HandoffReason, string>;
}

const LABELS: Record<Locale, Labels> = {
  'pt-BR': {
    title: 'Resumo automático do atendimento (só para a equipe)',
    contact: 'Contato',
    unknown: 'não identificado',
    wants: 'Quer',
    done: 'Já foi feito',
    pending: 'Pendente',
    lastMessages: 'Últimas mensagens do contato',
    tools: 'Ferramentas executadas',
    reason: 'Motivo da transferência',
    reasons: {
      INTENTION: 'ação do agente',
      LIMIT: 'limite de respostas',
      INACTIVITY: 'contato sem responder',
      OUT_OF_HOURS: 'fora do horário',
      CRM_OUTBOUND: 'mensagem enviada pelo CRM',
      NO_CREDIT: 'créditos de IA esgotados',
      FAILURE: 'falha na resposta do agente',
    },
  },
  en: {
    title: 'Automatic conversation summary (team only)',
    contact: 'Contact',
    unknown: 'not identified',
    wants: 'Wants',
    done: 'Already done',
    pending: 'Pending',
    lastMessages: 'Latest messages from the contact',
    tools: 'Tools executed',
    reason: 'Transfer reason',
    reasons: {
      INTENTION: 'agent action',
      LIMIT: 'reply limit',
      INACTIVITY: 'contact stopped replying',
      OUT_OF_HOURS: 'outside business hours',
      CRM_OUTBOUND: 'message sent from the CRM',
      NO_CREDIT: 'out of AI credits',
      FAILURE: 'agent reply failed',
    },
  },
  es: {
    title: 'Resumen automático de la atención (solo para el equipo)',
    contact: 'Contacto',
    unknown: 'no identificado',
    wants: 'Quiere',
    done: 'Ya se hizo',
    pending: 'Pendiente',
    lastMessages: 'Últimos mensajes del contacto',
    tools: 'Herramientas ejecutadas',
    reason: 'Motivo de la transferencia',
    reasons: {
      INTENTION: 'acción del agente',
      LIMIT: 'límite de respuestas',
      INACTIVITY: 'el contacto dejó de responder',
      OUT_OF_HOURS: 'fuera del horario',
      CRM_OUTBOUND: 'mensaje enviado desde el CRM',
      NO_CREDIT: 'créditos de IA agotados',
      FAILURE: 'falla en la respuesta del agente',
    },
  },
};

/** Texto da nota: com o resumo do modelo ou, sem ele, montado com os dados da conversa (D4). */
export function handoffNoteText(input: {
  locale: Locale;
  reason: HandoffReason;
  contactName: string | null;
  summary: HandoffSummary | null;
  transcript: HandoffTranscript;
}): string {
  const labels = LABELS[input.locale];
  const { summary, transcript } = input;
  const body = summary
    ? [
        `${labels.wants}: ${summary.wants}`,
        `${labels.done}: ${summary.done}`,
        `${labels.pending}: ${summary.pending}`,
      ]
    : [];
  if (!summary) {
    const messages = transcript.lines
      .filter((line) => line.from === 'contact')
      .slice(-FALLBACK_MESSAGES)
      .map((line) => `- ${line.text.slice(0, FALLBACK_MESSAGE_CHARS)}`);
    if (messages.length) body.push(`${labels.lastMessages}:`, ...messages);
    if (transcript.tools.length) {
      body.push(`${labels.tools}: ${transcript.tools.map((tool) => tool.name).join(', ')}`);
    }
  }
  return [
    labels.title,
    `${labels.contact}: ${input.contactName || labels.unknown}`,
    ...body,
    `${labels.reason}: ${labels.reasons[input.reason]}`,
  ].join('\n');
}
