'use client';

import { type PricingSettingsView, pricingSettingsSchema } from '@gptmaker/contracts';
import { useEffect, useState } from 'react';
import { Modal } from '@/components/modal';
import { Alert, buttonClass, Loading, Spinner } from '@/components/ui';
import { Field, inputClass } from '../../app/agents/agent-fields';
import { useAdmin } from '../admin-provider';
import { dateTime, message } from './shared';

type Draft = Record<keyof Omit<PricingSettingsView, 'updatedBy' | 'updatedAt'>, string>;

const toDraft = (view: PricingSettingsView): Draft => ({
  creditValueBrl: String(view.creditValueBrl),
  usdBrl: String(view.usdBrl),
  marginPct: String(view.marginPct),
  avgInputTokens: String(view.avgInputTokens),
  avgOutputTokens: String(view.avgOutputTokens),
});

/**
 * Parâmetros da sugestão de créditos (spec openrouter-models): valor de 1 crédito, câmbio manual,
 * margem e tokens médios. Mudar aqui só afeta as sugestões seguintes, nunca o custo de modelos já
 * cadastrados. Quem só consulta (SUPPORT) vê os valores sem poder alterar.
 */
export function PricingSettingsDialog({
  canEdit,
  onClose,
  onSaved,
}: {
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { api } = useAdmin();
  const [view, setView] = useState<PricingSettingsView | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api<PricingSettingsView>('/admin/models/pricing-settings')
      .then((loaded) => {
        if (cancelled) return;
        setView(loaded);
        setDraft(toDraft(loaded));
      })
      .catch(
        (e: unknown) =>
          !cancelled && setError(message(e, 'Não foi possível carregar os parâmetros.')),
      );
    return () => {
      cancelled = true;
    };
  }, [api]);

  const set = (key: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setDraft((current) => current && { ...current, [key]: e.target.value });

  async function save() {
    if (!draft) return;
    setError(null);
    const parsed = pricingSettingsSchema.safeParse({
      creditValueBrl: draft.creditValueBrl.trim() === '' ? undefined : Number(draft.creditValueBrl),
      usdBrl: draft.usdBrl.trim() === '' ? undefined : Number(draft.usdBrl),
      marginPct: draft.marginPct.trim() === '' ? undefined : Number(draft.marginPct),
      avgInputTokens: draft.avgInputTokens.trim() === '' ? undefined : Number(draft.avgInputTokens),
      avgOutputTokens:
        draft.avgOutputTokens.trim() === '' ? undefined : Number(draft.avgOutputTokens),
    });
    if (!parsed.success) {
      setError(
        'Confira os valores: câmbio, valor do crédito e tokens médios precisam ser positivos (tokens, inteiros) e a margem não pode ser negativa.',
      );
      return;
    }
    setBusy(true);
    try {
      await api('/admin/models/pricing-settings', {
        method: 'PUT',
        body: JSON.stringify(parsed.data),
      });
      onSaved();
    } catch (e) {
      setError(message(e, 'Não foi possível salvar.'));
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Parâmetros de preço"
      description="Usados só para sugerir os créditos de um modelo interno. Mudar aqui não altera o custo de modelos já cadastrados."
      onRequestClose={() => !busy && onClose()}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className={buttonClass('secondary')}
          >
            {canEdit ? 'Cancelar' : 'Fechar'}
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => void save()}
              disabled={busy || !draft}
              className={buttonClass()}
            >
              {busy && <Spinner className="size-4" />}
              Salvar
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        {!draft && !error && <Loading />}
        {draft && view && (
          <>
            <Field
              label="Valor de 1 crédito (R$)"
              hint="Padrão: R$ 197 ÷ 2.500 créditos, o plano mais barato."
            >
              <input
                type="number"
                step="any"
                min={0}
                value={draft.creditValueBrl}
                disabled={!canEdit}
                onChange={set('creditValueBrl')}
                className={inputClass}
              />
            </Field>
            <Field
              label="Câmbio dólar → real (R$)"
              hint={
                view.updatedBy
                  ? `Informado manualmente. Última alteração: ${view.updatedBy}, em ${dateTime(view.updatedAt)}.`
                  : `Informado manualmente. Ainda no valor de partida (${dateTime(view.updatedAt)}): confirme o câmbio do dia.`
              }
            >
              <input
                type="number"
                step="any"
                min={0}
                value={draft.usdBrl}
                disabled={!canEdit}
                onChange={set('usdBrl')}
                className={inputClass}
              />
            </Field>
            <Field label="Margem (%)" hint="100 dobra o custo. Zero cobra só o custo.">
              <input
                type="number"
                step="any"
                min={0}
                value={draft.marginPct}
                disabled={!canEdit}
                onChange={set('marginPct')}
                className={inputClass}
              />
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Tokens médios de entrada" hint="Histórico + base de conhecimento.">
                <input
                  type="number"
                  min={1}
                  value={draft.avgInputTokens}
                  disabled={!canEdit}
                  onChange={set('avgInputTokens')}
                  className={inputClass}
                />
              </Field>
              <Field label="Tokens médios de saída">
                <input
                  type="number"
                  min={1}
                  value={draft.avgOutputTokens}
                  disabled={!canEdit}
                  onChange={set('avgOutputTokens')}
                  className={inputClass}
                />
              </Field>
            </div>
          </>
        )}
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
