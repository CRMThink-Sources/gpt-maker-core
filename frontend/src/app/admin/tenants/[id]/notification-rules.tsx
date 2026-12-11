'use client';

import type { TenantNotificationRuleView } from '@gptmaker/contracts';
import { useEffect, useState } from 'react';
import { Alert, Card, Loading, Switch } from '@/components/ui';
import {
  RULE_STATE_LABELS,
  RULE_TYPE_LABELS,
  describeRule,
  notificationRulesApi,
} from '@/lib/notification-rules';
import { ApiRequestError } from '@/lib/platform-session';
import { useAdmin, useOperator } from '../../admin-provider';

function failure(e: unknown, fallback: string): string {
  return e instanceof ApiRequestError && !e.code.startsWith('HTTP_') ? e.message : fallback;
}

/** Avisos automáticos do portal: cada regra com o estado efetivo e a chave de desligar só aqui. */
export function TenantNotificationRules({ tenantId }: { tenantId: string }) {
  const { api } = useAdmin();
  const isAdmin = useOperator().role === 'ADMIN';
  const [items, setItems] = useState<TenantNotificationRuleView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    notificationRulesApi
      .forTenant(api, tenantId)
      .then((value) => !cancelled && setItems(value))
      .catch((e: unknown) => !cancelled && setError(failure(e, 'Não foi possível carregar.')));
    return () => {
      cancelled = true;
    };
  }, [api, tenantId]);

  async function change(ruleId: string, enabled: boolean) {
    setBusy(ruleId);
    try {
      setItems(await notificationRulesApi.setForTenant(api, tenantId, ruleId, enabled));
      setError(null);
    } catch (e) {
      setError(failure(e, 'Não foi possível alterar a regra neste portal.'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="mt-4">
      <div className="border-b border-zinc-100 px-5 py-3">
        <h2 className="text-sm font-semibold text-zinc-900">Avisos automáticos</h2>
        <p className="text-xs text-zinc-500">
          Desligar aqui vale só para este portal; a regra continua valendo para os demais.
        </p>
      </div>
      {error && (
        <Alert tone="error" className="m-4">
          {error}
        </Alert>
      )}
      {!items && !error && <Loading />}
      {items && items.length === 0 && (
        <p className="px-5 py-4 text-sm text-zinc-500">Nenhuma regra cadastrada.</p>
      )}
      {items && items.length > 0 && (
        <ul className="divide-y divide-zinc-100">
          {items.map(({ rule, state }) => (
            <li key={rule.id} className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
              <div>
                <p className="font-medium text-zinc-900">{RULE_TYPE_LABELS[rule.type]}</p>
                <p className="text-xs text-zinc-500">
                  {describeRule(rule.type, rule.days)} · {RULE_STATE_LABELS[state]}
                </p>
              </div>
              <Switch
                checked={state === 'ACTIVE'}
                disabled={!isAdmin || state === 'DISABLED_GLOBAL' || busy === rule.id}
                onChange={(value) => void change(rule.id, value)}
                label={`${RULE_TYPE_LABELS[rule.type]} de ${rule.days} dias neste portal`}
              />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
