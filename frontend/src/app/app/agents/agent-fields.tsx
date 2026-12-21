'use client';

import type {
  AgentSettings,
  AgentView,
  AvailableModel,
  BusinessHours,
  InactivityRules,
} from '@gptmaker/contracts';
import type { ReactNode } from 'react';
import { Avatar } from '@/components/ui';
import { useErrorMessage, useT } from '@/i18n';
import { ApiRequestError } from '@/lib/platform-session';

/**
 * Valores do formulário como o usuário os digitou; as telas montam o corpo da API. Comportamento,
 * tipo, tom e dados da empresa vêm da função do agente (aba Função).
 */
export interface AgentFormValues {
  name: string;
  avatarUrl: string;
  modelId: string;
  /** Só as settings que o usuário mexeu ou que o agente já tem; as demais não são enviadas. */
  settings: AgentSettings;
  /** `null` = atende 24h. */
  businessHours: BusinessHours | null;
  outOfHoursMessage: string;
  /** Fora do horário, transfere ao operador livre (padrão ligado). */
  outOfHoursTransfer: boolean;
  /** Degraus de inatividade (só motor interno); `null` = nenhum. */
  inactivityRules: InactivityRules | null;
}

export function initialValues(
  agent: AgentView | undefined,
  models: AvailableModel[],
): AgentFormValues {
  return {
    name: agent?.name ?? '',
    avatarUrl: agent?.avatarUrl ?? '',
    // Agente novo: o modelo inicial (spec ai-model-catalog), depois o padrão do catálogo.
    modelId:
      agent?.model.id ??
      models.find((model) => model.isInitial)?.id ??
      models.find((model) => model.isDefault)?.id ??
      models[0]?.id ??
      '',
    settings: { ...agent?.settings },
    businessHours: agent?.businessHours ?? null,
    outOfHoursMessage: agent?.outOfHoursMessage ?? '',
    outOfHoursTransfer: agent?.outOfHoursTransfer ?? true,
    inactivityRules: agent?.inactivityRules ?? null,
  };
}

/** Props comuns dos grupos de campos: valores atuais e como alterar um deles. */
export interface FieldsProps {
  values: AgentFormValues;
  set: <K extends keyof AgentFormValues>(key: K, value: AgentFormValues[K]) => void;
}

export const inputClass =
  'mt-1.5 block w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 shadow-xs placeholder:text-zinc-400 focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100 disabled:bg-zinc-50 disabled:text-zinc-500';

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block text-sm">
      <span className="font-medium text-zinc-800">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs text-zinc-500">{hint}</span>}
    </label>
  );
}

/**
 * Mensagem de uma falha de chamada à API: erro com código conhecido vem traduzido; qualquer outra
 * falha (rede, resposta sem envelope `HTTP_*`) usa o texto `fallback` da operação.
 */
export function useApiFailure() {
  const message = useErrorMessage('agentForm');
  return (error: unknown, fallback: string): string =>
    error instanceof ApiRequestError && !error.code.startsWith('HTTP_') ? message(error) : fallback;
}

export function IdentityFields({ values, set, autoFocus }: FieldsProps & { autoFocus?: boolean }) {
  const t = useT('agentForm');
  return (
    <>
      <div className="flex items-center gap-4">
        <Avatar name={values.name || '?'} src={values.avatarUrl || null} size="lg" />
        <div className="flex-1">
          <Field label={t('identity.nameLabel')} hint={t('identity.nameHint')}>
            <input
              className={inputClass}
              required
              maxLength={100}
              autoFocus={autoFocus}
              placeholder={t('identity.namePlaceholder')}
              value={values.name}
              onChange={(e) => set('name', e.target.value)}
            />
          </Field>
        </div>
      </div>
      <Field label={t('identity.photoLabel')} hint={t('identity.photoHint')}>
        <input
          className={inputClass}
          type="url"
          maxLength={2000}
          placeholder="https://"
          value={values.avatarUrl}
          onChange={(e) => set('avatarUrl', e.target.value)}
        />
      </Field>
    </>
  );
}

export function ModelFields({
  values,
  set,
  models,
  currentModel,
}: FieldsProps & {
  models: AvailableModel[];
  /** Modelo atual do agente, mostrado mesmo se o plano não o oferece mais. */
  currentModel?: AgentView['model'];
}) {
  const t = useT('agentForm');
  const options: Array<Pick<AvailableModel, 'id' | 'displayName' | 'creditsPerResponse'>> = [
    ...models,
  ];
  const outOfPlan = currentModel && !models.some((model) => model.id === currentModel.id);
  if (outOfPlan) options.unshift(currentModel);

  if (options.length === 0) {
    return <p className="text-sm text-red-700">{t('model.none')}</p>;
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t('model.ariaLabel')}>
      {options.map((model) => {
        const selected = values.modelId === model.id;
        const description = models.find((entry) => entry.id === model.id)?.description;
        return (
          <label
            key={model.id}
            className={`relative flex cursor-pointer flex-col rounded-lg border p-4 text-sm transition-colors has-disabled:cursor-default ${
              selected
                ? 'border-brand-500 bg-brand-50/50 ring-1 ring-brand-500'
                : 'border-zinc-200 hover:border-zinc-300'
            }`}
          >
            <input
              type="radio"
              name="model"
              className="sr-only"
              checked={selected}
              onChange={() => set('modelId', model.id)}
            />
            <span className="font-medium text-zinc-900">{model.displayName}</span>
            <span className="mt-0.5 text-xs font-medium text-brand-700">
              {t('model.credits', { count: model.creditsPerResponse })}
            </span>
            {description && <span className="mt-2 text-xs text-zinc-500">{description}</span>}
            {outOfPlan && model.id === currentModel.id && (
              <span className="mt-2 text-xs text-amber-700">{t('model.outOfPlan')}</span>
            )}
          </label>
        );
      })}
    </div>
  );
}
