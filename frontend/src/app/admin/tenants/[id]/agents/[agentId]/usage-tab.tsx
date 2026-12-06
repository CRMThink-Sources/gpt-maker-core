import type { AdminAgentUsage } from '@gptmaker/contracts';
import { useEffect, useState } from 'react';
import { Alert, Card, Loading } from '@/components/ui';
import { brl, defaultUsagePeriod, tokens, usd } from '@/lib/admin-agent';
import { ApiRequestError } from '@/lib/platform-session';
import { useAdmin } from '../../../../admin-provider';

const inputClass = 'rounded-md border border-zinc-300 px-2 py-1 text-sm';

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div>
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold tabular-nums text-zinc-900">{value}</dd>
      {hint && <p className="text-xs text-zinc-500">{hint}</p>}
    </div>
  );
}

/** Uso, custo e margem do agente no período (spec agent-admin-view); estimativa com câmbio vigente. */
export function UsageTab({ tenantId, agentId }: { tenantId: string; agentId: string }) {
  const { api } = useAdmin();
  const [period, setPeriod] = useState(() => defaultUsagePeriod());
  // O resultado carrega a URL que o gerou: ao trocar o período, o antigo deixa de valer sem
  // precisar zerar estado dentro do efeito.
  const url = `/admin/tenants/${tenantId}/agents/${agentId}/usage?from=${period.from}&to=${period.to}`;
  const [result, setResult] = useState<{
    url: string;
    data?: AdminAgentUsage;
    error?: string;
  } | null>(null);
  const current = result?.url === url ? result : null;
  const data = current?.data ?? null;
  const error = current?.error ?? null;

  useEffect(() => {
    let cancelled = false;
    api<AdminAgentUsage>(url)
      .then((d) => !cancelled && setResult({ url, data: d }))
      .catch(
        (e: unknown) =>
          !cancelled &&
          setResult({
            url,
            error:
              e instanceof ApiRequestError && !e.code.startsWith('HTTP_')
                ? e.message
                : 'Não foi possível carregar o uso.',
          }),
      );
    return () => {
      cancelled = true;
    };
  }, [api, url]);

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
      </div>

      {error && <Alert tone="error">{error}</Alert>}
      {!error && !data && <Loading />}
      {data && !data.measured && (
        <Alert tone="warning">
          Sem medição: este agente responde pelo GPTMaker, que não informa tokens nem custo por
          resposta. O consumo em créditos continua na página do portal.
        </Alert>
      )}
      {data?.measured && (
        <>
          <Card className="mb-4 p-5">
            <dl className="grid gap-4 sm:grid-cols-4">
              <Metric label="Respostas" value={tokens(data.totals.responses)} />
              <Metric
                label="Custo estimado"
                value={brl(data.totals.costBrl)}
                hint={usd(data.totals.costUsd)}
              />
              <Metric
                label="Créditos debitados"
                value={tokens(data.totals.credits)}
                hint={brl(data.totals.creditsValueBrl)}
              />
              <Metric label="Margem" value={brl(data.totals.marginBrl)} hint="créditos − custo" />
            </dl>
            <p className="mt-3 text-xs text-zinc-500">
              Estimativa com o câmbio (US$ 1 = {brl(data.usdBrl)}) e o valor do crédito (
              {brl(data.creditValueBrl)}) de hoje. Só conversas reais.
            </p>
          </Card>

          {data.days.length === 0 ? (
            <p className="text-sm text-zinc-500">Nenhum uso no período.</p>
          ) : (
            <Card className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-zinc-500">
                  <tr>
                    <th className="px-3 py-2">Dia</th>
                    <th className="px-3 py-2 text-right">Respostas</th>
                    <th className="px-3 py-2 text-right">Tokens (entrada/saída)</th>
                    <th className="px-3 py-2 text-right">Custo</th>
                    <th className="px-3 py-2 text-right">Créditos</th>
                    <th className="px-3 py-2 text-right">Margem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 tabular-nums">
                  {data.days.map((d) => (
                    <tr key={d.date}>
                      <td className="px-3 py-2">{d.date.split('-').reverse().join('/')}</td>
                      <td className="px-3 py-2 text-right">{tokens(d.responses)}</td>
                      <td className="px-3 py-2 text-right">
                        {tokens(d.promptTokens)} / {tokens(d.completionTokens)}
                      </td>
                      <td className="px-3 py-2 text-right">{brl(d.costBrl)}</td>
                      <td className="px-3 py-2 text-right">{tokens(d.credits)}</td>
                      <td
                        className={`px-3 py-2 text-right ${d.marginBrl < 0 ? 'text-red-600' : ''}`}
                      >
                        {brl(d.marginBrl)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          {data.test.responses > 0 && (
            <p className="mt-3 text-xs text-zinc-500">
              Teste do agente (fora da margem): {tokens(data.test.responses)} respostas, custo de{' '}
              {brl(data.test.costBrl)}.
            </p>
          )}
        </>
      )}
    </div>
  );
}
