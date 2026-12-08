'use client';

import type { ChatDialogView } from '@gptmaker/contracts';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChatIcon } from '@/components/icons';
import { Alert, buttonClass, Card, EmptyState, Loading } from '@/components/ui';
import { useErrorMessage, useFormat, useT } from '@/i18n';
import { chatsClient, contactLabel, mergeDialogs, portalChatsBase } from '@/lib/agent-chats';
import { useAppSession } from '../../../session-provider';
import { useAgent } from '../agent-context';

/** Aba Conversas: conversas reais do atendente do motor interno (spec agent-chats). */
export default function AgentChatsPage() {
  const { api } = useAppSession();
  const { agent } = useAgent();
  const t = useT('chats');
  const format = useFormat();
  const errorMessage = useErrorMessage('chats');
  const client = useMemo(() => chatsClient(api, portalChatsBase(agent.id)), [api, agent.id]);

  const [items, setItems] = useState<ChatDialogView[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [supported, setSupported] = useState(true);
  const [retentionDays, setRetentionDays] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let cancelled = false;
    client
      .dialogs()
      .then((page) => {
        if (cancelled) return;
        setItems(page.items);
        setCursor(page.nextCursor);
        setSupported(page.supported);
        setRetentionDays(page.retentionDays);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? errorMessage(e) : t('page.loadFailed'));
      });
    return () => {
      cancelled = true;
    };
  }, [client, errorMessage, t]);

  const more = useCallback(async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await client.dialogs(cursor);
      setItems((current) => mergeDialogs(current ?? [], page.items));
      setCursor(page.nextCursor);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  }, [client, cursor, errorMessage]);

  return (
    <>
      <div className="mb-6">
        <h2 className="text-lg font-semibold text-zinc-900">{t('page.title')}</h2>
        <p className="mt-0.5 text-sm text-zinc-500">{t('page.description')}</p>
        {retentionDays !== null && supported && (
          <p className="mt-1 text-xs text-zinc-500">
            {t('page.retention', { days: retentionDays })}
          </p>
        )}
      </div>

      {error && (
        <Alert tone="error" className="mb-6">
          {error}
        </Alert>
      )}

      {items === null ? (
        !error && <Loading label={t('page.loading')} />
      ) : !supported ? (
        <Alert tone="warning">{t('page.unsupported')}</Alert>
      ) : (
        <Card>
          {items.length === 0 ? (
            <EmptyState
              icon={<ChatIcon className="size-6" />}
              title={t('page.emptyTitle')}
              description={t('page.emptyDescription')}
            />
          ) : (
            <ul className="divide-y divide-zinc-100">
              {items.map((dialog) => (
                <li key={dialog.dialogId}>
                  <Link
                    href={`/app/agents/${agent.id}/chats/${encodeURIComponent(dialog.dialogId)}`}
                    className="flex flex-wrap items-center gap-4 px-5 py-4 hover:bg-zinc-50"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-zinc-900">
                        {contactLabel(dialog.contactName, dialog.dialogId)}
                      </p>
                      {dialog.contactName && (
                        <p className="truncate text-xs text-zinc-500">{dialog.dialogId}</p>
                      )}
                    </div>
                    <p className="text-xs text-zinc-500">
                      {t('page.messageCount', { count: dialog.messageCount })} ·{' '}
                      {format.dateTime(new Date(dialog.lastMessageAt), {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {cursor && (
            <div className="border-t border-zinc-100 p-4 text-center">
              <button
                type="button"
                onClick={() => void more()}
                disabled={loadingMore}
                className={buttonClass('secondary', 'sm')}
              >
                {loadingMore ? t('page.loading') : t('page.loadMore')}
              </button>
            </div>
          )}
        </Card>
      )}
    </>
  );
}
