'use client';

import {
  INACTIVITY_MAX_MINUTES,
  INACTIVITY_MAX_STEPS,
  INACTIVITY_MESSAGE_MAX,
  INACTIVITY_MIN_MINUTES,
  type InactivityRules,
  type InactivityStep,
  inactivityRulesSchema,
} from '@gptmaker/contracts';
import { createT, type T, useT } from '@/i18n';
import { Field, inputClass, type FieldsProps } from './agent-fields';

const PT_BR = createT('pt-BR', 'agentForm');

/** Mensagens da validação do contrato (`inactivity`) que têm tradução. */
const ISSUE_KEYS: Record<string, string> = {
  'os prazos devem ser crescentes': 'increasing',
  'a transferência deve ser o último degrau': 'transferLast',
};

export interface InactivityProblem {
  /** Posição (a partir de 0) do degrau com problema; `null` quando vale para a lista toda. */
  index: number | null;
  message: string;
}

/** Primeiro problema dos degraus (texto para o usuário) ou `null` se estiverem válidos. */
export function inactivityProblem(
  rules: InactivityRules | null,
  t: T = PT_BR,
): InactivityProblem | null {
  if (!rules) return null;
  const result = inactivityRulesSchema.safeParse(rules);
  if (result.success) return null;
  const issue = result.error.issues[0]!;
  const index = typeof issue.path[0] === 'number' ? issue.path[0] : null;
  const key = ISSUE_KEYS[issue.message];
  return { index, message: key ? t(`inactivity.problems.${key}`) : t('inactivity.problems.step') };
}

function newStep(previous: InactivityStep | undefined): InactivityStep {
  const afterMinutes = Math.min((previous?.afterMinutes ?? 0) + 10, INACTIVITY_MAX_MINUTES);
  return { afterMinutes, action: 'SEND_MESSAGE', message: '' };
}

export function InactivityFields({ values, set }: FieldsProps) {
  const t = useT('agentForm');
  const rules = values.inactivityRules ?? [];
  const problem = inactivityProblem(values.inactivityRules, t);

  // Sem degraus a configuração some (`null`), como no contrato.
  const update = (next: InactivityStep[]) => set('inactivityRules', next.length ? next : null);
  const patch = (index: number, step: InactivityStep) =>
    update(rules.map((item, i) => (i === index ? step : item)));
  const last = rules.at(-1);
  const canAdd = rules.length < INACTIVITY_MAX_STEPS && last?.action !== 'TRANSFER';

  return (
    <div className="space-y-5">
      <p className="text-sm text-zinc-500">{t('inactivity.hint')}</p>
      {rules.length === 0 && <p className="text-sm text-zinc-500">{t('inactivity.empty')}</p>}

      {rules.map((step, index) => {
        const number = index + 1;
        const stepProblem = problem?.index === index ? problem.message : null;
        return (
          <fieldset key={index} className="space-y-3 rounded-lg border border-zinc-200 p-4">
            <legend className="px-1 text-sm font-medium text-zinc-800">
              {t('inactivity.step', { number })}
            </legend>
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-sm">
                <span className="font-medium text-zinc-800">{t('inactivity.after')}</span>
                <input
                  type="number"
                  min={INACTIVITY_MIN_MINUTES}
                  max={INACTIVITY_MAX_MINUTES}
                  aria-label={t('inactivity.minutesLabel', { number })}
                  className={`${inputClass} w-28`}
                  value={step.afterMinutes}
                  onChange={(e) => patch(index, { ...step, afterMinutes: Number(e.target.value) })}
                />
              </label>
              <span className="pb-2 text-sm text-zinc-500">{t('inactivity.minutes')}</span>
              <label className="text-sm">
                <span className="font-medium text-zinc-800">{t('inactivity.action')}</span>
                <select
                  aria-label={t('inactivity.actionLabel', { number })}
                  className={inputClass}
                  value={step.action}
                  onChange={(e) =>
                    patch(
                      index,
                      e.target.value === 'TRANSFER'
                        ? { afterMinutes: step.afterMinutes, action: 'TRANSFER' }
                        : { afterMinutes: step.afterMinutes, action: 'SEND_MESSAGE', message: '' },
                    )
                  }
                >
                  <option value="SEND_MESSAGE">{t('inactivity.actions.SEND_MESSAGE')}</option>
                  <option value="TRANSFER">{t('inactivity.actions.TRANSFER')}</option>
                </select>
              </label>
              <button
                type="button"
                aria-label={t('inactivity.removeLabel', { number })}
                onClick={() => update(rules.filter((_, i) => i !== index))}
                className="pb-2 text-sm text-zinc-500 hover:text-red-600"
              >
                {t('inactivity.remove')}
              </button>
            </div>
            {step.action === 'SEND_MESSAGE' ? (
              <Field label={t('inactivity.messageLabel')} hint={t('inactivity.messageHint')}>
                <textarea
                  rows={2}
                  maxLength={INACTIVITY_MESSAGE_MAX}
                  aria-label={t('inactivity.messageAria', { number })}
                  className={inputClass}
                  value={step.message}
                  onChange={(e) => patch(index, { ...step, message: e.target.value })}
                />
              </Field>
            ) : (
              <p className="text-sm text-zinc-500">{t('inactivity.transferHint')}</p>
            )}
            {stepProblem && (
              <p role="alert" className="text-sm text-red-600">
                {stepProblem}
              </p>
            )}
          </fieldset>
        );
      })}

      {canAdd && (
        <button
          type="button"
          onClick={() => update([...rules, newStep(last)])}
          className="text-sm font-medium text-brand-700 hover:underline"
        >
          {t('inactivity.add')}
        </button>
      )}
      {rules.length > 0 && !canAdd && (
        <p className="text-sm text-zinc-500">
          {last?.action === 'TRANSFER' ? t('inactivity.lastIsTransfer') : t('inactivity.maxSteps')}
        </p>
      )}
    </div>
  );
}
