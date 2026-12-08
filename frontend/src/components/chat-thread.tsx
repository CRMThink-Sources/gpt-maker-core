'use client';

import type { ChatMessageView } from '@gptmaker/contracts';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { buttonClass } from '@/components/ui';

export type ChatThreadLabels = {
  agent: string;
  customer: string;
  viewTrace: string;
  loadOlder: string;
  loading: string;
};

/**
 * Conversa no estilo do WhatsApp: o painel tem altura fixa e só a lista de mensagens rola, então
 * a página não estoura (o rolador é `relative` para os `sr-only`, que são absolutos, não
 * esticarem a página). Não usa unidade de viewport: no iframe do Bitrix o quadro é redimensionado
 * pelo conteúdo e `dvh` criaria um laço que estica a página. Balões do cliente à esquerda e do
 * agente à direita, hora dentro do balão e separador por dia. Abre no fim da conversa; ao carregar
 * mensagens antigas a posição de leitura é mantida.
 */
export function ChatThread({
  title,
  subtitle,
  messages,
  labels,
  hasOlder,
  loadingOlder,
  onOlder,
  onViewTrace,
  formatTime,
  formatDay,
  header,
}: {
  title: string;
  subtitle?: string | null;
  messages: ChatMessageView[];
  labels: ChatThreadLabels;
  hasOlder: boolean;
  loadingOlder: boolean;
  onOlder: () => void;
  onViewTrace: (messageId: string) => void;
  formatTime: (iso: string) => string;
  formatDay: (iso: string) => string;
  /** Conteúdo à esquerda do título (ex.: botão de voltar). */
  header?: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  // Altura antes de carregar as mais antigas; se existir, ancora a leitura em vez de ir ao fim.
  const anchor = useRef<number | null>(null);
  const firstId = messages[0]?.id;
  const lastId = messages[messages.length - 1]?.id;

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (anchor.current !== null) {
      el.scrollTop = el.scrollHeight - anchor.current;
      anchor.current = null;
    } else {
      el.scrollTop = el.scrollHeight;
    }
    // Só reage a mudança de mensagem nas pontas, não a cada render.
  }, [firstId, lastId]);

  function loadOlder() {
    anchor.current = scroller.current?.scrollHeight ?? null;
    onOlder();
  }

  return (
    <section className="flex h-[34rem] flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white">
      <header className="flex shrink-0 items-center gap-3 border-b border-zinc-200 bg-zinc-50 px-4 py-3">
        {header}
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-zinc-900">{title}</h2>
          {subtitle && <p className="truncate text-xs text-zinc-500">{subtitle}</p>}
        </div>
      </header>
      <div
        ref={scroller}
        className="relative min-h-0 flex-1 space-y-1.5 overflow-y-auto overflow-x-hidden bg-[#efeae2] px-4 py-4"
      >
        {hasOlder && (
          <div className="pb-2 text-center">
            <button
              type="button"
              onClick={loadOlder}
              disabled={loadingOlder}
              className={buttonClass('secondary', 'sm')}
            >
              {loadingOlder ? labels.loading : labels.loadOlder}
            </button>
          </div>
        )}
        {messages.map((message, index) => {
          const fromAgent = message.role === 'AGENT';
          const day = formatDay(message.createdAt);
          const previous = messages[index - 1];
          const showDay = !previous || formatDay(previous.createdAt) !== day;
          return (
            <div key={message.id}>
              {showDay && (
                <div className="my-3 text-center">
                  <span className="rounded-lg bg-white/90 px-3 py-1 text-xs text-zinc-500 shadow-sm">
                    {day}
                  </span>
                </div>
              )}
              <div className={`flex ${fromAgent ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`min-w-0 max-w-[85%] rounded-lg px-3 py-1.5 text-sm shadow-sm sm:max-w-[70%] ${
                    fromAgent ? 'rounded-tr-none bg-[#d9fdd3]' : 'rounded-tl-none bg-white'
                  } text-zinc-900`}
                >
                  <span className="sr-only">{fromAgent ? labels.agent : labels.customer}: </span>
                  <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                    {message.content}
                  </p>
                  <div className="mt-0.5 flex items-center justify-end gap-3">
                    {fromAgent && (
                      <button
                        type="button"
                        onClick={() => onViewTrace(message.id)}
                        className="text-xs font-medium text-brand-700 hover:underline"
                      >
                        {labels.viewTrace}
                      </button>
                    )}
                    <time dateTime={message.createdAt} className="text-[11px] text-zinc-500">
                      {formatTime(message.createdAt)}
                    </time>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
