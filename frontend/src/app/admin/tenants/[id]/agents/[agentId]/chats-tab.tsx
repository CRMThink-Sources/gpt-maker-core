import type { ChatDialogView, ChatFailureView, ChatMessageView } from '@gptmaker/contracts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChatThread } from '@/components/chat-thread';
import { FailureDetailModal } from '@/components/failure-detail-modal';
import { ADMIN_TRACE_LABELS, ResponseTraceModal } from '@/components/response-trace-modal';
import { Alert, buttonClass, Card, Loading } from '@/components/ui';
import {
  adminChatsBase,
  chatsClient,
  contactLabel,
  mergeById,
  mergeDialogs,
} from '@/lib/agent-chats';
import { ApiRequestError } from '@/lib/platform-session';
import { useTraceViewer } from '@/lib/use-trace-viewer';
import { useAdmin } from '../../../../admin-provider';
import { dateTime } from '../../../shared';

const TZ = 'America/Sao_Paulo';

/** Mensagem do backend quando é de negócio (inclui o 503 da auditoria); senão o texto padrão. */
const messageOf = (error: unknown, fallback: string): string =>
  error instanceof ApiRequestError && !error.code.startsWith('HTTP_') ? error.message : fallback;

/**
 * Conversas do agente de motor interno (specs agent-chats e agent-admin-view): somente leitura.
 * Cada leitura — lista, conversa e rastro — é gravada na auditoria antes de o servidor responder;
 * se a gravação falha, nada é mostrado e a mensagem do servidor explica.
 */
export function ChatsTab({ tenantId, agentId }: { tenantId: string; agentId: string }) {
  const { api } = useAdmin();
  const client = useMemo(
    () => chatsClient(api, adminChatsBase(tenantId, agentId)),
    [api, tenantId, agentId],
  );
  const [dialogId, setDialogId] = useState<string | null>(null);

  return (
    <>
      <Alert tone="warning" className="mb-4">
        Cada leitura de conversa, mensagem e detalhe de resposta fica registrada na auditoria com o
        seu nome. Se o registro falhar, o conteúdo não é exibido.
      </Alert>
      {dialogId ? (
        <ChatView client={client} dialogId={dialogId} onBack={() => setDialogId(null)} />
      ) : (
        <DialogList client={client} onOpen={setDialogId} />
      )}
    </>
  );
}

type Client = ReturnType<typeof chatsClient>;

function DialogList({ client, onOpen }: { client: Client; onOpen: (dialogId: string) => void }) {
  const [items, setItems] = useState<ChatDialogView[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [supported, setSupported] = useState(true);
  const [retentionDays, setRetentionDays] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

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
      .catch(
        (e: unknown) =>
          !cancelled && setError(messageOf(e, 'Não foi possível carregar as conversas.')),
      );
    return () => {
      cancelled = true;
    };
  }, [client]);

  async function more() {
    if (!cursor) return;
    try {
      const page = await client.dialogs(cursor);
      setItems((current) => mergeDialogs(current ?? [], page.items));
      setCursor(page.nextCursor);
    } catch (e) {
      setError(messageOf(e, 'Não foi possível carregar mais conversas.'));
    }
  }

  if (error) return <Alert tone="error">{error}</Alert>;
  if (items === null) return <Loading />;
  if (!supported) {
    return (
      <Alert tone="warning">
        Este agente usa o motor do GPTMaker: as conversas ficam no GPTMaker e não são guardadas
        aqui.
      </Alert>
    );
  }
  return (
    <Card>
      {retentionDays !== null && (
        <p className="border-b border-zinc-100 px-5 py-3 text-xs text-zinc-500">
          Conversas guardadas por {retentionDays} dias.
        </p>
      )}
      {items.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-zinc-500">Nenhuma conversa guardada.</p>
      ) : (
        <ul className="divide-y divide-zinc-100">
          {items.map((dialog) => (
            <li key={dialog.dialogId}>
              <button
                type="button"
                onClick={() => onOpen(dialog.dialogId)}
                className="flex w-full flex-wrap items-center gap-4 px-5 py-3 text-left hover:bg-zinc-50"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-zinc-900">
                    {contactLabel(dialog.contactName, dialog.dialogId)}
                  </span>
                  {dialog.contactName && (
                    <span className="block truncate text-xs text-zinc-500">{dialog.dialogId}</span>
                  )}
                </span>
                <span className="text-xs text-zinc-500">
                  {dialog.messageCount} mensagens · {dateTime(dialog.lastMessageAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {cursor && (
        <div className="border-t border-zinc-100 p-4 text-center">
          <button
            type="button"
            onClick={() => void more()}
            className={buttonClass('secondary', 'sm')}
          >
            Carregar mais
          </button>
        </div>
      )}
    </Card>
  );
}

function ChatView({
  client,
  dialogId,
  onBack,
}: {
  client: Client;
  dialogId: string;
  onBack: () => void;
}) {
  const [items, setItems] = useState<ChatMessageView[] | null>(null);
  const [failures, setFailures] = useState<ChatFailureView[]>([]);
  const [openFailure, setOpenFailure] = useState<ChatFailureView | null>(null);
  const [contactName, setContactName] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadTrace = useCallback(
    (messageId: string) => client.adminTrace(dialogId, messageId),
    [client, dialogId],
  );
  const failure = useCallback((e: unknown) => messageOf(e, ADMIN_TRACE_LABELS.loadFailed), []);
  const viewer = useTraceViewer(loadTrace, failure);
  const [traceMessage, setTraceMessage] = useState<string | null>(null);
  const loadResponseCall = useCallback(
    (callIndex: number) => client.responseCall(dialogId, traceMessage ?? '', callIndex),
    [client, dialogId, traceMessage],
  );
  const loadFailureCall = useCallback(
    (callIndex: number) => client.failureCall(dialogId, openFailure?.id ?? '', callIndex),
    [client, dialogId, openFailure],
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
      .catch(
        (e: unknown) =>
          !cancelled && setError(messageOf(e, 'Não foi possível carregar a conversa.')),
      );
    return () => {
      cancelled = true;
    };
  }, [client, dialogId]);

  async function older() {
    if (!cursor) return;
    try {
      const page = await client.messages(dialogId, cursor);
      setItems((current) => mergeById(page.items, current ?? []));
      setFailures((current) => mergeById(page.failures, current));
      setCursor(page.nextCursor);
    } catch (e) {
      setError(messageOf(e, 'Não foi possível carregar as mensagens anteriores.'));
    }
  }

  return (
    <>
      {error && (
        <Alert tone="error" className="mb-4">
          {error}
        </Alert>
      )}
      {items === null ? (
        !error && <Loading />
      ) : (
        <ChatThread
          header={
            <button
              type="button"
              onClick={onBack}
              aria-label="Conversas"
              className="text-zinc-500 hover:text-zinc-800"
            >
              ←
            </button>
          }
          title={contactLabel(contactName, dialogId)}
          subtitle={contactName ? dialogId : null}
          messages={items}
          labels={{
            agent: 'Atendente',
            customer: 'Cliente',
            viewTrace: 'Ver o que o atendente usou',
            loadOlder: 'Carregar mensagens anteriores',
            loading: 'Carregando…',
            failureTitle: 'Falha ao responder uma mensagem do cliente',
            failureCategories: {
              RESPONSE: 'O atendente não conseguiu gerar a resposta.',
              PROVIDER: 'O serviço do modelo de IA não respondeu.',
              CONFIGURATION: 'O atendente não está configurado para responder.',
            },
            failureHandedOff: 'A conversa foi encaminhada para um atendente.',
            failureDetails: 'Ver detalhes',
          }}
          failures={failures}
          onViewFailure={setOpenFailure}
          hasOlder={cursor !== null}
          loadingOlder={false}
          onOlder={() => void older()}
          onViewTrace={(messageId) => {
            setTraceMessage(messageId);
            viewer.open(messageId);
          }}
          formatTime={(iso) =>
            new Date(iso).toLocaleTimeString('pt-BR', { timeZone: TZ, timeStyle: 'short' })
          }
          formatDay={(iso) =>
            new Date(iso).toLocaleDateString('pt-BR', { timeZone: TZ, dateStyle: 'medium' })
          }
        />
      )}
      {openFailure?.detail && (
        <FailureDetailModal
          detail={openFailure.detail}
          handedOff={openFailure.handedOff}
          loadCall={loadFailureCall}
          onClose={() => setOpenFailure(null)}
        />
      )}
      {viewer.state && (
        <ResponseTraceModal
          showPrompt
          loadCall={loadResponseCall}
          labels={ADMIN_TRACE_LABELS}
          state={viewer.state}
          onClose={viewer.close}
        />
      )}
    </>
  );
}
