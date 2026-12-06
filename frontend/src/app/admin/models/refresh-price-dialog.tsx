'use client';

import { type AdminModelView, refreshModelPriceSchema } from '@gptmaker/contracts';
import { useState } from 'react';
import { Modal } from '@/components/modal';
import { Alert, buttonClass, Spinner } from '@/components/ui';
import { formatPricePerMillion } from '@/lib/admin-models';
import { Field, inputClass } from '../../app/agents/agent-fields';
import { useAdmin } from '../admin-provider';
import { dateTime, message } from './shared';

/**
 * Reajuste explícito de um modelo cujo preço mudou no OpenRouter (spec openrouter-models): mostra
 * o preço gravado e o atual lado a lado e só atualiza quando o operador confirma. O custo em
 * créditos vem preenchido com a sugestão recalculada, mas é decisão dele.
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
  const [cost, setCost] = useState<number | null>(
    drift?.suggestedCredits ?? model.creditsPerResponse,
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!drift || !recorded) return null;

  async function save() {
    setError(null);
    const parsed = refreshModelPriceSchema.safeParse({ creditsPerResponse: cost ?? undefined });
    if (!parsed.success || cost === null) {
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
      title={`Atualizar preço: ${model.displayName}`}
      description="O OpenRouter mudou o preço deste modelo. O preço gravado e o custo em créditos só mudam se você confirmar."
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
            Atualizar preço
          </button>
        </div>
      }
    >
      <div className="space-y-4">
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
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
