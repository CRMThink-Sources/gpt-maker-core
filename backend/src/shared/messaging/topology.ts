/** Exchanges e filas do RabbitMQ; cada seção acrescenta as suas (design D5/D9). */
export const EXCHANGES = {
  /** Eventos do crmthink-platform (`/platform/events`), roteados pelo `type` do evento. */
  paymentsEvents: 'payments.events',
  /**
   * Mensagens recebidas pelos chatbots (design D5). `x-consistent-hash` pela routing key (chave
   * do diálogo): mensagens do mesmo diálogo caem sempre na mesma partição, processadas em ordem.
   */
  channelInbound: 'channel.inbound',
  /** Mensagens que esgotaram as tentativas (fanout para a DLQ). */
  channelDeadLetter: 'channel.dlx',
  /** Consumo do agente (design D5/D8), roteado pelo tipo: `usage.response` por resposta entregue. */
  usageEvents: 'usage.events',
  /**
   * Webhooks do GPTMaker gravados em `agent_event` (design D12), roteados pelo nome do evento
   * (`onTransfer`, `onNewMessage`...): gatilhos (10.7) e transferência para humano (9.8).
   */
  triggersEvents: 'triggers.events',
} as const;

export const QUEUES = {
  installationEvents: 'payments.installation-events',
  /** `subscription.*` e `purchase.*` de `payments.events` (12.3). */
  subscriptionEvents: 'payments.subscription-events',
  /** DLQ de `channel.inbound`: inspeção manual, nunca reprocessada sozinha. */
  channelDeadLetter: 'channel.inbound.dlq',
  /**
   * `usage.response` para o débito (consumidor na tarefa 11.4). Declarada já: sem fila ligada, a
   * exchange descartaria os eventos publicados antes do billing existir.
   */
  usageResponse: 'billing.usage-response',
  /** Todos os eventos de `triggers.events` para a avaliação dos gatilhos (consumidor na 10.7). */
  triggerEvaluation: 'triggers.evaluation',
  /** `onTransfer` de `triggers.events`: transferência para humano (9.8). */
  channelTransfer: 'channel.transfer',
  /** Transferências que falharam (inspeção manual; falha transitória já foi retentada pelos clientes). */
  channelTransferDeadLetter: 'channel.transfer.dlq',
  /**
   * Nota de resumo da transferência (spec agent-handoff-note), pela exchange padrão. Melhor
   * esforço: sem retentativa nem DLQ.
   */
  channelHandoffNote: 'channel.handoff-note',
  /**
   * Publicações da função do agente (design D5), pela exchange padrão. Uma mensagem por agente; o
   * estado fica no banco, então mensagem perdida é retomada pela varredura do worker.
   */
  functionPublication: 'agent-functions.publication',
  /**
   * Indexação de treinamento de texto na base de conhecimento do motor interno (spec
   * agent-knowledge-base), pela exchange padrão. O estado fica no banco; mensagem perdida é
   * retomada pela varredura do worker.
   */
  knowledgeIndex: 'knowledge.index',
} as const;

/** Routing keys de `usage.events`. */
export const USAGE_EVENTS = {
  response: 'usage.response',
} as const;

/** Partição `index` de `channel.inbound` (uma fila, um consumidor por partição). */
export function channelInboundQueue(index: number): string {
  return `channel.inbound.${index}`;
}

/**
 * Exchange e fila de espera de uma tentativa (o nome leva o atraso: mudar a configuração cria
 * filas novas em vez de colidir com o TTL das existentes). A fila não tem consumidor; vencido o
 * TTL, a mensagem volta para `channel.inbound` com a routing key original, então cai na mesma
 * partição do diálogo.
 */
export function channelRetryName(delayMs: number): string {
  return `channel.retry.${delayMs}ms`;
}

/**
 * Exchange e fila de espera do lote de mensagens do cliente (spec inbound-message-batching). Mesmo
 * molde das retentativas: sem consumidor, TTL = janela e, vencido, o aviso volta a
 * `channel.inbound` com a routing key do diálogo (mesma partição). O atraso está no nome.
 */
export function channelDebounceName(delayMs: number): string {
  return `channel.debounce.${delayMs}ms`;
}

/** Cabeçalhos das mensagens de `channel.inbound`. */
export const CHANNEL_HEADERS = {
  /** Tentativas já feitas (ausente na primeira entrega). */
  attempt: 'x-attempt',
  lastError: 'x-last-error',
  /** Aviso de fechamento do lote: JSON `{ seq, attempt }` (ver `inbound-batch.ts`). */
  batch: 'x-batch',
} as const;

/**
 * Canais AMQP com prefetch próprio. `channel.inbound`: uma mensagem por vez em cada partição,
 * para processar o diálogo em ordem (as partições seguem em paralelo).
 */
export const AMQP_CHANNELS = {
  channelInbound: 'channel-inbound',
} as const;
