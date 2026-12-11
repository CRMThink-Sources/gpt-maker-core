'use client';

import { type AdminModelView, refreshModelPriceSchema } from '@gptmaker/contracts';
import { useState } from 'react';
import { Modal } from '@/components/modal';
import { Alert, Badge, buttonClass, Spinner } from '@/components/ui';
import {
  CAPABILITIES_UNKNOWN_LABEL,
  capabilitiesDriftSummary,
  capabilityBadges,
  formatPricePerMillion,
} from '@/lib/admin-models';
import { Field, inputClass } from '../../app/agents/agent-fields';
import { useAdmin } from '../admin-provider';
import { dateTime, message } from './shared';

/**
 * Reajuste explícito de um modelo cujo preço ou capacidades mudaram no OpenRouter (spec
 * openrouter-models): mostra o gravado e o atual lado a lado e só atualiza quando o operador
 * confirma. O custo em créditos vem preenchido com a sugestão recalculada, mas é decisão dele; com
 * divergência só de capacidades não há custo a reajustar e nada é enviado além da confirmação.
 */
export function RefreshPriceDialog({
  model,
  onClose,
  onSaved,
}: {
  model: AdminModelView;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { api } = useAdmin();
  const drift = model.priceDrift;
  const recorded = model.priceSnapshot;
  const capDrift = model.capabilitiesDrift;
  const capSummary = capDrift ? capabilitiesDriftSummary(capDrift) : null;
  const [cost, setCost] = useState<number | null>(
    drift?.suggestedCredits ?? model.creditsPerResponse,
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if ((!drift || !recorded) && !capDrift) return null;

  async function save() {
    setError(null);
    // Só divergência de capacidades: sem custo a decidir, o servidor mantém o atual.
    const parsed = refreshModelPriceSchema.safeParse(
      drift ? { creditsPerResponse: cost ?? undefined } : {},
    );
    if (!parsed.success || (drift && cost === null)) {
      setError(
        parsed.success
          ? 'Informe os créditos por resposta.'
          : (parsed.error.issues[0]?.message ?? 'Dados inválidos.'),
      );
      return;
    }
    setBusy(true);
    try {
      await api(`/admin/models/${model.id}/refresh-price`, {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      onSaved();
    } catch (e) {
      setError(message(e, 'Não foi possível atualizar o preço.'));
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`${drift ? 'Atualizar preço' : 'Atualizar capacidades'}: ${model.displayName}`}
      description={
        drift
          ? 'O OpenRouter mudou este modelo. O preço gravado, as capacidades e o custo em créditos só mudam se você confirmar.'
          : 'O OpenRouter mudou as capacidades deste modelo. O que está gravado só muda se você confirmar.'
      }
      onRequestClose={() => !busy && onClose()}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className={buttonClass('secondary')}
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={busy}
            className={buttonClass()}
          >
            {busy && <Spinner className="size-4" />}
            {drift ? 'Atualizar preço' : 'Atualizar capacidades'}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {drift && recorded && (
          <>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-zinc-500">
                  <th className="py-1 font-medium" />
                  <th className="py-1 font-medium">Gravado em {dateTime(recorded.takenAt)}</th>
                  <th className="py-1 font-medium">Agora no OpenRouter</th>
                </tr>
              </thead>
              <tbody className="tabular-nums text-zinc-900">
                <tr className="border-t border-zinc-100">
                  <th scope="row" className="py-1.5 text-left font-normal text-zinc-500">
                    Entrada (por 1M)
                  </th>
                  <td>{formatPricePerMillion(recorded.pricePromptUsd)}</td>
                  <td>{formatPricePerMillion(drift.currentPromptUsd)}</td>
                </tr>
                <tr className="border-t border-zinc-100">
                  <th scope="row" className="py-1.5 text-left font-normal text-zinc-500">
                    Saída (por 1M)
                  </th>
                  <td>{formatPricePerMillion(recorded.priceCompletionUsd)}</td>
                  <td>{formatPricePerMillion(drift.currentCompletionUsd)}</td>
                </tr>
              </tbody>
            </table>
            <Field
              label="Créditos por resposta"
              hint={`Hoje: ${model.creditsPerResponse}. Sugestão com o preço atual: ${drift.suggestedCredits}. Deixe o valor de hoje para manter o custo.`}
            >
              <input
                type="number"
                min={1}
                value={cost ?? ''}
                onChange={(e) => setCost(e.target.value === '' ? null : Number(e.target.value))}
                className={inputClass}
              />
            </Field>
          </>
        )}
        {capDrift && capSummary && (
          <div>
            <p className="text-sm font-medium text-zinc-800">Capacidades</p>
            <div className="mt-1 space-y-1 text-sm">
              <Badge tone={capSummary.critical ? 'red' : 'amber'}>{capSummary.headline}</Badge>
              {capSummary.removed.length > 0 && (
                <p className="text-zinc-600">Deixou de informar: {capSummary.removed.join(', ')}</p>
              )}
              {capSummary.added.length > 0 && (
                <p className="text-zinc-600">Passou a informar: {capSummary.added.join(', ')}</p>
              )}
              <p className="flex flex-wrap items-center gap-1.5 text-zinc-600">
                Agora no OpenRouter:{' '}
                {capabilityBadges(capDrift.current).length === 0 && CAPABILITIES_UNKNOWN_LABEL}
                {capabilityBadges(capDrift.current).map((badge) => (
                  <Badge key={badge.key} tone={badge.tone}>
                    {badge.label}
                  </Badge>
                ))}
              </p>
            </div>
          </div>
        )}
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
