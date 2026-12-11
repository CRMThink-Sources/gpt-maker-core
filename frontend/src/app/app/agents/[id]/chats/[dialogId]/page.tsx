'use client';

import type { ChatFailureView, ChatMessageView } from '@gptmaker/contracts';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChatThread } from '@/components/chat-thread';
import { ResponseTraceModal, type TraceAnalysis } from '@/components/response-trace-modal';
import { Alert, Loading } from '@/components/ui';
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
  const [failures, setFailures] = useState<ChatFailureView[]>([]);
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

  // Estável entre renderizações: o painel recarrega quando `load` muda.
  const analysis = useMemo<TraceAnalysis>(
    () => ({
      labels: MESSAGES[locale].chats.analysis,
      load: (messageId) => client.analysisState(dialogId, messageId),
      run: (messageId, expectation) =>
        client.analyze(dialogId, messageId, {
          expectation: expectation.trim() || undefined,
          locale,
        }),
      errorMessage,
    }),
    [client, dialogId, locale, errorMessage],
  );

  useEffect(() => {
    let cancelled = false;
    client
      .messages(dialogId)
      .then((page) => {
        if (cancelled) return;
        setItems(page.items);
        setFailures(page.failures);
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
      setFailures((current) => mergeById(page.failures, current));
      setCursor(page.nextCursor);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoadingOlder(false);
    }
  }

  return (
    <>
      {error && (
        <Alert tone="error" className="mb-6">
          {error}
        </Alert>
      )}

      {items === null ? (
        !error && <Loading label={t('page.loading')} />
      ) : (
        <ChatThread
          header={
            <Link
              href={`/app/agents/${agent.id}/chats`}
              aria-label={t('chat.back')}
              className="text-zinc-500 hover:text-zinc-800"
            >
              ←
            </Link>
          }
          title={contactLabel(contactName, dialogId)}
          subtitle={contactName ? dialogId : null}
          messages={items}
          labels={{
            agent: t('chat.agent'),
            customer: t('chat.customer'),
            viewTrace: t('chat.viewTrace'),
            loadOlder: t('chat.loadOlder'),
            loading: t('page.loading'),
            failureTitle: t('chat.failureTitle'),
            failureCategories: {
              RESPONSE: t('chat.failureResponse'),
              PROVIDER: t('chat.failureProvider'),
              CONFIGURATION: t('chat.failureConfiguration'),
            },
            failureHandedOff: t('chat.failureHandedOff'),
            failureDetails: t('chat.failureDetails'),
          }}
          failures={failures}
          hasOlder={cursor !== null}
          loadingOlder={loadingOlder}
          onOlder={() => void older()}
          onViewTrace={viewer.open}
          formatTime={(iso) => format.dateTime(new Date(iso), { timeStyle: 'short' })}
          formatDay={(iso) => format.dateTime(new Date(iso), { dateStyle: 'medium' })}
        />
      )}

      {viewer.state && (
        <ResponseTraceModal
          labels={MESSAGES[locale].chats.trace}
          state={viewer.state}
          onClose={viewer.close}
          analysis={analysis}
        />
      )}
    </>
  );
}
