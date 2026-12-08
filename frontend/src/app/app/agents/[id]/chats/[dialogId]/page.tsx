'use client';

import type { ChatMessageView } from '@gptmaker/contracts';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ResponseTraceModal } from '@/components/response-trace-modal';
import { Alert, buttonClass, Loading } from '@/components/ui';
import { MESSAGES } from '@/i18n/config';
import { useErrorMessage, useFormat, useLocale, useT } from '@/i18n';
import { chatsClient, contactLabel, mergeById, portalChatsBase } from '@/lib/agent-chats';
import { useTraceViewer } from '@/lib/use-trace-viewer';
import { useAppSession } from '../../../../session-provider';
import { useAgent } from '../../agent-context';

/** Mensagens de uma conversa, com o botão do rastro em cada resposta do agente. */
export default function AgentChatPage() {
  const { dialogId: rawDialogId } = useParams<{ dialogId: string }>();
  const dialogId = decodeURIComponent(rawDialogId);
  const { api } = useAppSession();
  const { agent } = useAgent();
  const t = useT('chats');
  const { locale } = useLocale();
  const format = useFormat();
  const errorMessage = useErrorMessage('chats');
  const client = useMemo(() => chatsClient(api, portalChatsBase(agent.id)), [api, agent.id]);

  const [items, setItems] = useState<ChatMessageView[] | null>(null);
  const [contactName, setContactName] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const loadTrace = useCallback(
    (messageId: string) => client.trace(dialogId, messageId),
    [client, dialogId],
  );
  const traceFailure = useCallback(
    (e: unknown) =>
      e instanceof Error ? errorMessage(e) : MESSAGES[locale].chats.trace.loadFailed,
    [errorMessage, locale],
  );
  const viewer = useTraceViewer(loadTrace, traceFailure);

  useEffect(() => {
    let cancelled = false;
    client
      .messages(dialogId)
      .then((page) => {
        if (cancelled) return;
        setItems(page.items);
        setContactName(page.contactName);
        setCursor(page.nextCursor);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(errorMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, [client, dialogId, errorMessage]);

  async function older() {
    if (!cursor) return;
    setLoadingOlder(true);
    try {
      const page = await client.messages(dialogId, cursor);
      setItems((current) => mergeById(page.items, current ?? []));
      setCursor(page.nextCursor);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoadingOlder(false);
    }
  }

  return (
    <>
      <div className="mb-6">
        <Link
          href={`/app/agents/${agent.id}/chats`}
          className="text-sm text-zinc-500 hover:text-zinc-800"
        >
          ← {t('chat.back')}
        </Link>
        <h2 className="mt-1 text-lg font-semibold text-zinc-900">
          {contactLabel(contactName, dialogId)}
        </h2>
        {contactName && <p className="text-xs text-zinc-500">{dialogId}</p>}
      </div>

      {error && (
        <Alert tone="error" className="mb-6">
          {error}
        </Alert>
      )}

      {items === null ? (
        !error && <Loading label={t('page.loading')} />
      ) : (
        <div className="space-y-3">
          {cursor && (
            <div className="text-center">
              <button
                type="button"
                onClick={() => void older()}
                disabled={loadingOlder}
                className={buttonClass('secondary', 'sm')}
              >
                {loadingOlder ? t('page.loading') : t('chat.loadOlder')}
              </button>
            </div>
          )}
          {items.map((message) => {
            const fromAgent = message.role === 'AGENT';
            return (
              <div
                key={message.id}
                className={`flex ${fromAgent ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[75%] rounded-2xl px-4 py-2.5 text-sm ${
                    fromAgent ? 'bg-brand-50 text-zinc-900' : 'bg-zinc-100 text-zinc-900'
                  }`}
                >
                  <p className="text-xs font-medium text-zinc-500">
                    {fromAgent ? t('chat.agent') : t('chat.customer')} ·{' '}
                    {format.dateTime(new Date(message.createdAt), {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap">{message.content}</p>
                  {fromAgent && (
                    <button
                      type="button"
                      onClick={() => viewer.open(message.id)}
                      className="mt-2 text-xs font-medium text-brand-700 hover:underline"
                    >
                      {t('chat.viewTrace')}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {viewer.state && (
        <ResponseTraceModal
          labels={MESSAGES[locale].chats.trace}
          state={viewer.state}
          onClose={viewer.close}
        />
      )}
    </>
  );
}
