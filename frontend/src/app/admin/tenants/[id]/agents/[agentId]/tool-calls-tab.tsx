import {
  type AdminAgentToolCall,
  type AdminAgentToolCalls,
  type AdminToolCallKind,
  type AdminToolCallOutcome,
  type AdminToolCallSource,
  TOOL_CALL_KINDS,
  TOOL_CALL_OUTCOMES,
  TOOL_CALL_SOURCES,
} from '@gptmaker/contracts';
import { useEffect, useState } from 'react';
import { Alert, Badge, Card, Loading } from '@/components/ui';
import {
  defaultUsagePeriod,
  TOOL_KIND_LABELS,
  TOOL_OUTCOME_LABELS,
  TOOL_SOURCE_LABELS,
  toolCallsPath,
  toolOutcomeTone,
  tokens,
} from '@/lib/admin-agent';
import { ApiRequestError } from '@/lib/platform-session';
import { useAdmin } from '../../../../admin-provider';
import { dateTime } from '../../../shared';

const inputClass = 'rounded-md border border-zinc-300 px-2 py-1 text-sm';

/** Mensagem do backend quando é de negócio (ex.: sessão expirada); senão o texto padrão. */
const messageOf = (error: unknown, fallback: string): string =>
  error instanceof ApiRequestError && !error.code.startsWith('HTTP_') ? error.message : fallback;

/** Só metadados: o texto da conversa e os dados do cliente final nunca chegam a esta tela. */
export function ToolCallsTab({ tenantId, agentId }: { tenantId: string; agentId: string }) {
  const { api } = useAdmin();
  const [period, setPeriod] = useState(() => defaultUsagePeriod());
  const [kind, setKind] = useState<AdminToolCallKind | ''>('');
  const [outcome, setOutcome] = useState<AdminToolCallOutcome | ''>('');
  const [source, setSource] = useState<AdminToolCallSource | ''>('');
  const url = toolCallsPath(tenantId, agentId, { ...period, kind, outcome, source });

  // O resultado carrega a URL que o gerou: trocar um filtro invalida o antigo sem zerar estado
  // dentro do efeito. O "carregar mais" segue a mesma regra.
  const [result, setResult] = useState<{
    url: string;
    data?: AdminAgentToolCalls;
    error?: string;
  } | null>(null);
  // Páginas extras, com o carregamento e o erro, presas à URL: um "carregar mais" que termina
  // depois de o filtro mudar não mexe na lista nova.
  const [more, setMore] = useState<{
    url: string;
    items: AdminAgentToolCall[];
    nextCursor: string | null;
    loading: boolean;
    error: string | null;
  } | null>(null);

  const current = result?.url === url ? result : null;
  const data = current?.data ?? null;
  const error = current?.error ?? null;
  const extra = more?.url === url ? more : null;
  const items = data ? [...data.items, ...(extra?.items ?? [])] : [];
  const nextCursor = extra ? extra.nextCursor : (data?.nextCursor ?? null);
  const loadingMore = extra?.loading ?? false;
  const moreError = extra?.error ?? null;

  // Período que começa antes do prazo de guarda mostraria vazio no que já foi apagado.
  const retentionLimit = data
    ? new Date(Date.now() - data.retentionDays * 86_400_000).toLocaleDateString('pt-BR')
    : '';
  const olderThanRetention = data
    ? Date.parse(`${period.from}T00:00:00`) < Date.now() - data.retentionDays * 86_400_000
    : false;

  useEffect(() => {
    let cancelled = false;
    api<AdminAgentToolCalls>(url)
      .then((d) => {
        if (cancelled) return;
        setResult({ url, data: d });
        // Primeira página nova: as páginas extras e o cursor de antes (de outra busca ou da mesma
        // URL já paginada) deixam de valer, senão voltar a um filtro repetiria ou pularia linhas.
        setMore(null);
      })
      .catch(
        (e: unknown) =>
          !cancelled &&
          setResult({
            url,
            error: messageOf(e, 'Não foi possível carregar as chamadas.'),
          }),
      );
    return () => {
      cancelled = true;
    };
  }, [api, url]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    const base = { items: extra?.items ?? [], nextCursor };
    setMore({ url, ...base, loading: true, error: null });
    try {
      const page = await api<AdminAgentToolCalls>(
        toolCallsPath(tenantId, agentId, { ...period, kind, outcome, source }, nextCursor),
      );
      // `prev.url !== url`: o filtro mudou enquanto esperava; esta resposta já não é desta lista.
      setMore((prev) =>
        prev?.url === url
          ? {
              url,
              items: [...base.items, ...page.items],
              nextCursor: page.nextCursor,
              loading: false,
              error: null,
            }
          : prev,
      );
    } catch (e) {
      setMore((prev) =>
        prev?.url === url
          ? {
              ...prev,
              loading: false,
              error: messageOf(e, 'Não foi possível carregar mais chamadas.'),
            }
          : prev,
      );
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          De
          <input
            type="date"
            aria-label="Data inicial"
            value={period.from}
            onChange={(e) => e.target.value && setPeriod({ ...period, from: e.target.value })}
            className={inputClass}
          />
        </label>
        <label className="flex items-center gap-2">
          até
          <input
            type="date"
            aria-label="Data final"
            value={period.to}
            onChange={(e) => e.target.value && setPeriod({ ...period, to: e.target.value })}
            className={inputClass}
          />
        </label>
        <select
          aria-label="Origem da ferramenta"
          value={kind}
          onChange={(e) => setKind(e.target.value as AdminToolCallKind | '')}
          className={inputClass}
        >
          <option value="">Todas as origens</option>
          {TOOL_CALL_KINDS.map((k) => (
            <option key={k} value={k}>
              {TOOL_KIND_LABELS[k]}
            </option>
          ))}
        </select>
        <select
          aria-label="Resultado"
          value={outcome}
          onChange={(e) => setOutcome(e.target.value as AdminToolCallOutcome | '')}
          className={inputClass}
        >
          <option value="">Todos os resultados</option>
          {TOOL_CALL_OUTCOMES.map((o) => (
            <option key={o} value={o}>
              {TOOL_OUTCOME_LABELS[o]}
            </option>
          ))}
        </select>
        <select
          aria-label="Tipo de conversa"
          value={source}
          onChange={(e) => setSource(e.target.value as AdminToolCallSource | '')}
          className={inputClass}
        >
          <option value="">Real e teste</option>
          {TOOL_CALL_SOURCES.map((s) => (
            <option key={s} value={s}>
              {TOOL_SOURCE_LABELS[s]}
            </option>
          ))}
        </select>
      </div>

      {error && <Alert tone="error">{error}</Alert>}
      {!error && !data && <Loading />}
      {data && !data.measured && (
        <Alert tone="warning">
          Sem registro: este agente responde pelo GPTMaker, que executa as próprias ferramentas e
          não informa as chamadas.
        </Alert>
      )}
      {data?.measured && (
        <>
          {olderThanRetention && (
            <div className="mb-4">
              <Alert tone="warning">
                Os registros são guardados por {data.retentionDays} dias. O que veio antes de{' '}
                {retentionLimit} não aparece aqui, mesmo que o agente tenha chamado ferramentas.
              </Alert>
            </div>
          )}
          {data.summary.length > 0 && (
            <ul aria-label="Resumo" className="mb-4 flex flex-wrap gap-2">
              {data.summary.map((row) => (
                <li key={`${row.kind}-${row.outcome}`}>
                  <Card className="px-3 py-2 text-sm">
                    <span className="font-medium text-zinc-900">{TOOL_KIND_LABELS[row.kind]}</span>{' '}
                    <Badge tone={toolOutcomeTone(row.outcome)}>
                      {TOOL_OUTCOME_LABELS[row.outcome]}
                    </Badge>
                    <span className="ml-2 tabular-nums text-zinc-700">{tokens(row.count)}</span>
                    <span className="ml-1 text-xs text-zinc-500">
                      · média {tokens(row.avgMs)} ms
                    </span>
                  </Card>
                </li>
              ))}
            </ul>
          )}

          {items.length === 0 ? (
            <p className="text-sm text-zinc-500">Nenhuma chamada de ferramenta no período.</p>
          ) : (
            <Card className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-zinc-500">
                  <tr>
                    <th className="px-3 py-2">Quando</th>
                    <th className="px-3 py-2">Origem</th>
                    <th className="px-3 py-2">Ferramenta</th>
                    <th className="px-3 py-2">Resultado</th>
                    <th className="px-3 py-2 text-right">Duração</th>
                    <th className="px-3 py-2">Conversa</th>
                    <th className="px-3 py-2">Mensagem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {items.map((call) => (
                    <tr key={call.id}>
                      <td className="whitespace-nowrap px-3 py-2">{dateTime(call.createdAt)}</td>
                      <td className="px-3 py-2">{TOOL_KIND_LABELS[call.kind]}</td>
                      <td className="px-3 py-2 break-all">{call.toolName ?? '—'}</td>
                      <td className="px-3 py-2">
                        <Badge tone={toolOutcomeTone(call.outcome)}>
                          {TOOL_OUTCOME_LABELS[call.outcome]}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {tokens(call.durationMs)} ms
                      </td>
                      <td className="px-3 py-2">{TOOL_SOURCE_LABELS[call.source]}</td>
                      <td className="px-3 py-2 font-mono text-xs break-all text-zinc-500">
                        {call.messageId}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          {moreError && (
            <div className="mt-3">
              <Alert tone="error">{moreError}</Alert>
            </div>
          )}
          {nextCursor && (
            <button
              type="button"
              onClick={loadMore}
              disabled={loadingMore}
              className="mt-3 rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
            >
              {loadingMore ? 'Carregando…' : 'Carregar mais'}
            </button>
          )}
          <p className="mt-3 text-xs text-zinc-500">
            Registros guardados por {data.retentionDays} dias. Só metadados: a tela não mostra
            argumentos, retorno nem o texto das conversas. O nome da ferramenta é o que o cliente
            deu à intenção; chamadas a ferramentas que não existem aparecem sem nome.
          </p>
        </>
      )}
    </div>
  );
}
