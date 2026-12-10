'use client';

import { type McpConnectionView, mcpUrlProblem, type McpToolView } from '@gptmaker/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LinkIcon } from '@/components/icons';
import { Modal } from '@/components/modal';
import { Alert, Badge, buttonClass, Card, Spinner, Switch } from '@/components/ui';
import {
  authorizeMcpConnection,
  buildMcpBody,
  cancelMcpAuthorization,
  createMcpConnection,
  listMcpConnections,
  listenMcpOAuth,
  listMcpTools,
  MCP_STATUS,
  MCP_URL_TYPES,
  mcpErrorMessage,
  removeMcpConnection,
  setMcpToolActive,
  syncMcpTools,
  updateMcpConnection,
} from '@/lib/mcp-connections';
import { Field, inputClass } from '../agent-fields';
import { useAppSession } from '../../session-provider';
import { useAgent } from './agent-context';

/** Janela do provedor OAuth; abre antes do `await` para o navegador não bloquear. */
function openAuthWindow(): Window | null {
  return window.open('', 'mcp-oauth', 'width=600,height=720');
}

/**
 * Conduz a janela de autorização: manda a janela para o provedor e espera o aviso da página de
 * retorno (só da API, só da janela aberta). Fechar a janela sem concluir também encerra a espera.
 */
function useOAuthWindow(apiBaseUrl: string, onDone: (outcome: 'connected' | 'failed') => void) {
  const stop = useRef<(() => void) | null>(null);
  const current = useRef<Window | null>(null);
  const cancel = useCallback(() => {
    stop.current?.();
    current.current?.close();
    current.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);
  const watch = useCallback(
    (popup: Window | null, url: string | null) => {
      stop.current?.();
      if (!popup || !url) {
        popup?.close();
        onDone('failed');
        return;
      }
      current.current = popup;
      popup.location.href = url;
      const unlisten = listenMcpOAuth(popup, apiBaseUrl, (outcome) => {
        cleanup();
        popup.close();
        onDone(outcome);
      });
      // Janela fechada sem avisar: dá uma volta a mais antes de declarar falha, para o aviso que
      // chega junto com o fechamento não perder para o poll.
      let closedTicks = 0;
      const timer = window.setInterval(() => {
        closedTicks = popup.closed ? closedTicks + 1 : 0;
        if (closedTicks >= 2) {
          cleanup();
          onDone('failed');
        }
      }, 800);
      function cleanup() {
        unlisten();
        window.clearInterval(timer);
        stop.current = null;
      }
      stop.current = cleanup;
    },
    [apiBaseUrl, onDone],
  );
  return { watch, cancel };
}

interface FormState {
  name: string;
  description: string;
  url: string;
  urlType: McpConnectionView['urlType'];
  headers: { name: string; value: string }[];
  oauth: boolean;
}

const EMPTY: FormState = {
  name: '',
  description: '',
  url: '',
  urlType: 'STREAMABLEHTTP',
  headers: [],
  oauth: false,
};

/** Painel "Conexões MCP" do agente: um card por conexão (spec agent-mcp-connections). */
export function McpConnectionsCard() {
  const { session, api, config } = useAppSession();
  const { agent } = useAgent();
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  const canManage = session.canManage && agent.status !== 'OUT_OF_SYNC';
  const [items, setItems] = useState<McpConnectionView[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<McpConnectionView | 'new' | null>(null);
  const [removing, setRemoving] = useState<McpConnectionView | null>(null);
  const [toolsOf, setToolsOf] = useState<McpConnectionView | null>(null);

  const reload = useCallback(
    () =>
      listMcpConnections(api, agent.id)
        .then((list) => {
          setItems(list);
          setLoadError(null);
        })
        .catch((e: unknown) =>
          setLoadError(mcpErrorMessage(e, 'Não foi possível carregar as conexões MCP.')),
        ),
    [api, agent.id],
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  const finishAuth = useCallback(
    (outcome: 'connected' | 'failed') => {
      setWaiting(null);
      setNotice(
        outcome === 'connected'
          ? { tone: 'success', text: 'Conexão autorizada.' }
          : { tone: 'error', text: 'A autorização não foi concluída. Tente de novo.' },
      );
      void reload();
    },
    [reload],
  );
  const { watch: watchAuth, cancel: cancelWatch } = useOAuthWindow(config.apiBaseUrl, finishAuth);
  const attempt = useRef(0);

  async function authorize(item: McpConnectionView) {
    setNotice(null);
    const popup = openAuthWindow();
    if (!popup) {
      setNotice({ tone: 'error', text: 'Libere os pop-ups deste site e tente de novo.' });
      return;
    }
    const mine = ++attempt.current;
    setWaiting(item.id);
    try {
      const view = await authorizeMcpConnection(api, agent.id, item.id);
      // Cancelado enquanto a requisição andava: não abre o provedor.
      if (mine !== attempt.current) {
        popup.close();
        return;
      }
      watchAuth(popup, view.authorizationUrl);
    } catch (e) {
      popup?.close();
      setWaiting(null);
      setNotice({
        tone: 'error',
        text: mcpErrorMessage(e, 'Não foi possível iniciar a autorização. Tente de novo.'),
      });
    }
  }

  async function cancelAuth(item: McpConnectionView) {
    attempt.current++;
    cancelWatch();
    setWaiting(null);
    await cancelMcpAuthorization(api, agent.id, item.id).catch(() => undefined);
    void reload();
  }

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
              <LinkIcon className="size-4.5" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-zinc-900">Conexões MCP</h2>
              <p className="mt-0.5 text-sm text-zinc-500">
                Conecte servidores MCP (ERP, agenda, loja, base interna) para o agente usar as
                ferramentas deles na conversa. Aqui aparecem só as conexões criadas pelo ThinkFlow.
              </p>
            </div>
          </div>
          {canManage && (
            <button
              type="button"
              className={buttonClass('primary')}
              onClick={() => setEditing('new')}
            >
              Adicionar conexão
            </button>
          )}
        </div>
      </Card>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {agent.engine === 'internal' && items?.some((item) => item.status === 'connected') && (
        <Alert tone="warning">
          No chat de teste o agente chama as ferramentas MCP de verdade: o que elas fazem no
          servidor (criar, alterar, enviar) acontece mesmo.
        </Alert>
      )}
      {loadError && (
        <Alert tone="error">
          <p>{loadError}</p>
          <button
            type="button"
            className={`${buttonClass('secondary', 'sm')} mt-2`}
            onClick={() => void reload()}
          >
            Tentar de novo
          </button>
        </Alert>
      )}
      {!loadError && items === null && (
        <p className="flex items-center gap-2 text-sm text-zinc-600" role="status">
          <Spinner className="size-4" /> Carregando conexões…
        </p>
      )}
      {items?.length === 0 && (
        <Card className="px-5 py-8 text-center">
          <p className="text-sm text-zinc-500">Este agente ainda não tem conexões MCP.</p>
        </Card>
      )}
      {items && items.length > 0 && (
        <ul className="space-y-4">
          {items.map((item) => {
            const badge = MCP_STATUS[item.status];
            return (
              <li key={item.id}>
                <Card>
                  <div className="space-y-1 px-5 pt-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-zinc-900">{item.name}</h3>
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                    </div>
                    <p className="truncate text-xs text-zinc-500">{item.url}</p>
                    {item.description && (
                      <p className="pt-1 text-sm text-zinc-600">{item.description}</p>
                    )}
                    {item.status === 'error' && item.lastError && (
                      <p className="text-xs text-red-700">{item.lastError}</p>
                    )}
                  </div>
                  <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-zinc-100 px-5 py-3">
                    {canManage &&
                      item.authType === 'OAUTH' &&
                      (item.status === 'pending_auth' || item.status === 'reauth_required') &&
                      (waiting === item.id ? (
                        <button
                          type="button"
                          className={buttonClass('secondary', 'sm')}
                          aria-label={`Cancelar autorização de ${item.name}`}
                          onClick={() => void cancelAuth(item)}
                        >
                          Cancelar
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={buttonClass('primary', 'sm')}
                          aria-label={`Autorizar ${item.name}`}
                          onClick={() => void authorize(item)}
                        >
                          Autorizar
                        </button>
                      ))}
                    <button
                      type="button"
                      className={buttonClass('secondary', 'sm')}
                      aria-label={`Ferramentas de ${item.name}`}
                      onClick={() => setToolsOf(item)}
                    >
                      Ferramentas
                    </button>
                    {canManage && (
                      <>
                        <button
                          type="button"
                          className={buttonClass('secondary', 'sm')}
                          aria-label={`Editar ${item.name}`}
                          onClick={() => setEditing(item)}
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          className={buttonClass('danger', 'sm')}
                          aria-label={`Remover ${item.name}`}
                          onClick={() => setRemoving(item)}
                        >
                          Remover
                        </button>
                      </>
                    )}
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {editing && (
        <ConnectionForm
          current={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(started) => {
            setEditing(null);
            if (started) {
              setNotice(null);
              setWaiting(started.view.id);
              watchAuth(started.popup, started.view.authorizationUrl);
            }
            void reload();
          }}
        />
      )}
      {removing && (
        <RemoveDialog
          item={removing}
          onClose={() => setRemoving(null)}
          onRemoved={() => {
            setRemoving(null);
            void reload();
          }}
        />
      )}
      {toolsOf && (
        <ToolsDialog
          item={toolsOf}
          canManage={canManage}
          onClose={() => {
            setToolsOf(null);
            void reload();
          }}
        />
      )}
    </div>
  );
}

function ConnectionForm({
  current,
  onClose,
  onSaved,
}: {
  current: McpConnectionView | null;
  onClose: () => void;
  onSaved: (started?: { view: McpConnectionView; popup: Window | null }) => void;
}) {
  const { api } = useAppSession();
  const { agent } = useAgent();
  const [form, setForm] = useState<FormState>(
    current
      ? {
          name: current.name,
          description: current.description,
          url: current.url,
          urlType: current.urlType,
          headers: current.headerNames.map((name) => ({ name, value: '' })),
          oauth: current.authType === 'OAUTH' && agent.engine === 'internal',
        }
      : EMPTY,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const setHeader = (i: number, patch: Partial<FormState['headers'][number]>) =>
    set(
      'headers',
      form.headers.map((h, j) => (j === i ? { ...h, ...patch } : h)),
    );

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body = buildMcpBody(form);
      // OAuth abre a janela do provedor; abrir antes do `await` evita o bloqueio de pop-up.
      const needsAuth =
        form.oauth &&
        (!current ||
          current.authType !== 'OAUTH' ||
          current.url !== form.url.trim() ||
          current.urlType !== form.urlType);
      const popup = needsAuth ? openAuthWindow() : null;
      if (needsAuth && !popup) {
        setError('Libere os pop-ups deste site e tente de novo.');
        return;
      }
      let view: McpConnectionView;
      try {
        view = current
          ? await updateMcpConnection(api, agent.id, current.id, body)
          : await createMcpConnection(api, agent.id, body);
      } catch (e) {
        popup?.close();
        throw e;
      }
      if (form.oauth && view.authorizationUrl) onSaved({ view, popup });
      else {
        popup?.close();
        onSaved();
      }
    } catch (e) {
      setError(mcpErrorMessage(e, 'Não foi possível salvar a conexão. Tente de novo.'));
    } finally {
      setBusy(false);
    }
  }

  // Mesma regra do servidor (contratos): erro de URL aparece antes de enviar.
  const url = form.url.trim();
  const urlProblem = url ? mcpUrlProblem(url, process.env.NODE_ENV === 'development') : null;
  const incomplete = !form.name.trim() || !form.description.trim() || !url;

  const title = current ? 'Editar conexão MCP' : 'Adicionar conexão MCP';
  return (
    <Modal
      title={title}
      description={agent.name}
      onRequestClose={() => !busy && onClose()}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className={buttonClass('secondary')}
            disabled={busy}
            onClick={onClose}
          >
            Cancelar
          </button>
          <button
            type="button"
            className={buttonClass('primary')}
            disabled={busy || incomplete || urlProblem !== null}
            onClick={save}
          >
            {busy ? 'Conectando…' : 'Salvar'}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        <Field label="Nome">
          <input
            className={inputClass}
            value={form.name}
            onChange={(e) => set('name', e.target.value)}
          />
        </Field>
        <Field
          label="Descrição"
          hint="Explica ao agente quando usar as ferramentas deste servidor."
        >
          <textarea
            className={inputClass}
            rows={2}
            value={form.description}
            onChange={(e) => set('description', e.target.value)}
          />
        </Field>
        <Field
          label="URL do servidor"
          hint={urlProblem ?? 'Precisa ser https e acessível pela internet.'}
        >
          <input
            className={inputClass}
            aria-invalid={urlProblem !== null}
            value={form.url}
            placeholder="https://mcp.suaempresa.com/mcp"
            onChange={(e) => set('url', e.target.value)}
          />
        </Field>
        <Field label="Transporte">
          <select
            className={inputClass}
            value={form.urlType}
            onChange={(e) => set('urlType', e.target.value as FormState['urlType'])}
          >
            {Object.entries(MCP_URL_TYPES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        {agent.engine === 'internal' && (
          <Field label="Autenticação">
            <select
              className={inputClass}
              value={form.oauth ? 'OAUTH' : 'HEADERS'}
              onChange={(e) => set('oauth', e.target.value === 'OAUTH')}
            >
              <option value="HEADERS">Cabeçalhos (token ou chave)</option>
              <option value="OAUTH">OAuth (login no provedor)</option>
            </select>
          </Field>
        )}
        {form.oauth && (
          <p className="text-xs text-zinc-500">
            Ao salvar, abrimos a janela do provedor para você autorizar o acesso. O servidor precisa
            oferecer OAuth com registro automático de cliente.
          </p>
        )}
        <fieldset hidden={form.oauth}>
          <legend className="text-sm font-medium text-zinc-800">Cabeçalhos de autenticação</legend>
          {form.headers.map((h, i) => (
            <div key={i} className="mt-2 flex gap-2">
              <input
                aria-label={`Nome do cabeçalho ${i + 1}`}
                className={`${inputClass} mt-0`}
                placeholder="Authorization"
                value={h.name}
                onChange={(e) => setHeader(i, { name: e.target.value })}
              />
              <input
                aria-label={`Valor do cabeçalho ${i + 1}`}
                type="password"
                autoComplete="off"
                className={`${inputClass} mt-0`}
                placeholder={current?.headerNames.includes(h.name) ? 'Mantido' : 'Valor'}
                value={h.value}
                onChange={(e) => setHeader(i, { value: e.target.value })}
              />
              <button
                type="button"
                className={buttonClass('secondary', 'sm')}
                aria-label={`Remover cabeçalho ${i + 1}`}
                onClick={() =>
                  set(
                    'headers',
                    form.headers.filter((_, j) => j !== i),
                  )
                }
              >
                Remover
              </button>
            </div>
          ))}
          <button
            type="button"
            className={`${buttonClass('secondary', 'sm')} mt-2`}
            onClick={() => set('headers', [...form.headers, { name: '', value: '' }])}
          >
            Adicionar cabeçalho
          </button>
          <p className="mt-1.5 text-xs text-zinc-500">
            Os valores ficam guardados cifrados e não são exibidos depois de salvos.
          </p>
        </fieldset>
      </div>
    </Modal>
  );
}

function RemoveDialog({
  item,
  onClose,
  onRemoved,
}: {
  item: McpConnectionView;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const { api } = useAppSession();
  const { agent } = useAgent();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await removeMcpConnection(api, agent.id, item.id);
      onRemoved();
    } catch (e) {
      setError(mcpErrorMessage(e, 'Não foi possível remover a conexão. Tente de novo.'));
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Remover a conexão?"
      description={item.name}
      onRequestClose={() => !busy && onClose()}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className={buttonClass('secondary')}
            disabled={busy}
            onClick={onClose}
          >
            Cancelar
          </button>
          <button type="button" className={buttonClass('danger')} disabled={busy} onClick={remove}>
            {busy ? 'Removendo…' : 'Remover'}
          </button>
        </div>
      }
    >
      {error && <Alert tone="error">{error}</Alert>}
      <p className="text-sm text-zinc-600">
        O agente deixa de usar as ferramentas deste servidor MCP.
      </p>
    </Modal>
  );
}

function ToolsDialog({
  item,
  canManage,
  onClose,
}: {
  item: McpConnectionView;
  canManage: boolean;
  onClose: () => void;
}) {
  const { api } = useAppSession();
  const { agent } = useAgent();
  const [tools, setTools] = useState<McpToolView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listMcpTools(api, agent.id, item.id)
      .then((list) => !cancelled && setTools(list))
      .catch(
        (e: unknown) =>
          !cancelled && setError(mcpErrorMessage(e, 'Não foi possível carregar as ferramentas.')),
      );
    return () => {
      cancelled = true;
    };
  }, [api, agent.id, item.id]);

  async function toggle(tool: McpToolView, active: boolean) {
    setBusy(true);
    setError(null);
    try {
      const saved = await setMcpToolActive(api, agent.id, item.id, tool.id, active);
      setTools((list) => list?.map((t) => (t.id === saved.id ? saved : t)) ?? list);
    } catch (e) {
      setError(mcpErrorMessage(e, 'Não foi possível alterar a ferramenta.'));
    } finally {
      setBusy(false);
    }
  }

  async function sync() {
    setBusy(true);
    setError(null);
    try {
      setTools(await syncMcpTools(api, agent.id, item.id));
    } catch (e) {
      setError(mcpErrorMessage(e, 'Não foi possível sincronizar as ferramentas.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Ferramentas da conexão"
      description={item.name}
      onRequestClose={() => !busy && onClose()}
      footer={
        <div className="flex justify-between gap-2">
          {canManage ? (
            <button
              type="button"
              className={buttonClass('secondary')}
              disabled={busy}
              onClick={sync}
            >
              Sincronizar
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            className={buttonClass('primary')}
            disabled={busy}
            onClick={onClose}
          >
            Fechar
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="error">{error}</Alert>}
        {!tools && !error && (
          <p className="flex items-center gap-2 text-sm text-zinc-600" role="status">
            <Spinner className="size-4" /> Carregando ferramentas…
          </p>
        )}
        {tools?.length === 0 && (
          <p className="text-sm text-zinc-500">O servidor não expõe ferramentas.</p>
        )}
        {tools && tools.length > 0 && (
          <>
            <p className="text-xs text-zinc-500">
              Ferramentas novas ficam desativadas até você ativá-las. Ative só o que o agente deve
              poder fazer.
            </p>
            <ul className="divide-y divide-zinc-100">
              {tools.map((tool) => (
                <li key={tool.id} className="flex items-start justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-zinc-900">{tool.name}</p>
                    {tool.description && (
                      <p className="text-xs text-zinc-500">{tool.description}</p>
                    )}
                  </div>
                  <Switch
                    checked={tool.active}
                    disabled={!canManage || busy}
                    label={`Ferramenta ${tool.name}`}
                    onChange={(value) => toggle(tool, value)}
                  />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Modal>
  );
}
