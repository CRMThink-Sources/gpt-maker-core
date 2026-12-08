'use client';

import {
  type AgentFunctionView,
  type AgentView,
  type AnswerIssue,
  type AvailableModel,
  type CreateAgentInput,
  type FunctionAnswers,
  type FunctionPreview,
  type FunctionTemplateContent,
  validateFunctionAnswers,
} from '@gptmaker/contracts';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { BotIcon, CheckIcon } from '@/components/icons';
import { Modal } from '@/components/modal';
import { Stepper } from '@/components/stepper';
import { Alert, buttonClass, Loading } from '@/components/ui';
import { useLocale, useT } from '@/i18n';
import { ApiRequestError } from '@/lib/platform-session';
import { useAppSession } from '../session-provider';
import { useTransferAgents } from './use-transfer-agents';
import { useAiKey } from './use-function-review';
import {
  type AgentFormValues,
  IdentityFields,
  initialValues,
  ModelFields,
  useApiFailure,
} from './agent-fields';
import { BehaviorMeter, FunctionForm, FunctionFormOutline } from './function-form';
import { FunctionPreviewView } from './function-preview';

const STEP_KEYS = ['function', 'identity', 'form', 'preview'] as const;

/** Problemas das respostas devolvidos pela API (`FUNCTION_ANSWERS_INVALID`). */
function issuesOf(error: unknown): AnswerIssue[] | null {
  if (!(error instanceof ApiRequestError) || error.code !== 'FUNCTION_ANSWERS_INVALID') return null;
  return (error.details as { issues?: AnswerIssue[] } | undefined)?.issues ?? null;
}

/** Criação de agente por função (design D6), num modal sobre a lista. */
export function CreateAgentWizard({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (agent: AgentView) => void;
}) {
  const t = useT('agentForm');
  const failure = useApiFailure();
  const steps = useMemo(
    () =>
      STEP_KEYS.map((key) => ({
        title: t(`wizard.steps.${key}.title`),
        description: t(`wizard.steps.${key}.description`),
      })),
    [t],
  );
  const { api } = useAppSession();
  const transferAgents = useTransferAgents();
  const aiKey = useAiKey(api);
  const [functions, setFunctions] = useState<AgentFunctionView[] | null>(null);
  const [models, setModels] = useState<AvailableModel[] | null>(null);
  const [values, setValues] = useState<AgentFormValues | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [form, setForm] = useState<FunctionTemplateContent | null>(null);
  const [answers, setAnswers] = useState<FunctionAnswers>({});
  const [issues, setIssues] = useState<AnswerIssue[]>([]);
  const [preview, setPreview] = useState<FunctionPreview | null>(null);
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingClose, setConfirmingClose] = useState(false);

  // Cada carga da lista de funções leva um número: a resposta de uma carga mais antiga (outro
  // idioma) nunca sobrescreve a mais nova.
  const loadSeq = useRef(0);
  useEffect(() => {
    let cancelled = false;
    const mine = ++loadSeq.current;
    Promise.all([
      api<{ functions: AgentFunctionView[] }>('/app/agent-functions'),
      api<{ models: AvailableModel[] }>('/app/models'),
    ])
      .then(([fn, md]) => {
        if (cancelled) return;
        if (mine === loadSeq.current) setFunctions(fn.functions);
        setModels(md.models);
        setValues(initialValues(undefined, md.models));
      })
      .catch((e: unknown) => !cancelled && setError(failure(e, t('failures.loadFunctions'))));
    return () => {
      cancelled = true;
    };
    // `failure` e `t` mudam só com o idioma: não refazem a carga.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  // Trocar o idioma recarrega o formulário das funções no novo idioma; as respostas e o nome
  // digitados ficam, porque dependem só dos ids (spec function-template-i18n).
  const { locale } = useLocale();
  const shownLocale = useRef(locale);
  useEffect(() => {
    if (shownLocale.current === locale) return;
    shownLocale.current = locale;
    let cancelled = false;
    const mine = ++loadSeq.current;
    api<{ functions: AgentFunctionView[] }>('/app/agent-functions')
      .then((fn) => !cancelled && mine === loadSeq.current && setFunctions(fn.functions))
      .catch((e: unknown) => !cancelled && setError(failure(e, t('failures.loadFunctions'))));
    if (chosen) {
      api<AgentFunctionView & { form: FunctionTemplateContent }>(
        `/app/agent-functions/${encodeURIComponent(chosen)}`,
      )
        .then((fn) => !cancelled && mine === loadSeq.current && setForm(fn.form))
        .catch((e: unknown) => !cancelled && setError(failure(e, t('failures.loadForm'))));
    }
    return () => {
      cancelled = true;
    };
    // `chosen` é lido no momento da troca; só o idioma dispara a recarga.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale]);

  const set = <K extends keyof AgentFormValues>(key: K, value: AgentFormValues[K]) =>
    setValues((current) => (current ? { ...current, [key]: value } : current));

  async function choose(code: string) {
    if (code === chosen && form) return;
    setError(null);
    setBusy(true);
    try {
      const fn = await api<AgentFunctionView & { form: FunctionTemplateContent }>(
        `/app/agent-functions/${encodeURIComponent(code)}`,
      );
      setChosen(code);
      setForm(fn.form);
      setAnswers({});
      setIssues([]);
    } catch (e) {
      setError(failure(e, t('failures.loadForm')));
    } finally {
      setBusy(false);
    }
  }

  // Ainda não há agente: a ajuda vai pelo código da função escolhida.
  const assist = useMemo(
    () =>
      chosen
        ? { api, endpoint: `/app/agent-functions/${encodeURIComponent(chosen)}/assist`, aiKey }
        : undefined,
    [api, chosen, aiKey],
  );

  function requestClose() {
    if (busy) return;
    if (chosen || values?.name.trim()) setConfirmingClose(true);
    else onClose();
  }

  function body(): CreateAgentInput {
    return {
      name: values!.name.trim(),
      avatarUrl: values!.avatarUrl.trim() || undefined,
      modelId: values!.modelId || undefined,
      functionCode: chosen!,
      answers,
    };
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!values || !form || !chosen) {
      if (step === 0 && !chosen) setError(t('wizard.pickFunction'));
      return;
    }
    setError(null);
    if (step === 2) {
      // Valida aqui o mesmo que a API valida: o cliente vê o campo antes de ir à prévia.
      const result = validateFunctionAnswers(form, answers);
      setIssues(result.issues);
      if (result.issues.length) {
        setError(t('wizard.reviewFields'));
        return;
      }
      setBusy(true);
      try {
        setPreview(
          await api<FunctionPreview>('/app/agent-functions/preview', {
            method: 'POST',
            body: JSON.stringify({
              functionCode: chosen,
              agentName: values.name,
              modelId: values.modelId || undefined,
              answers,
            }),
          }),
        );
        setStep(3);
      } catch (e) {
        setError(failure(e, t('failures.preview')));
      } finally {
        setBusy(false);
      }
      return;
    }
    if (step < steps.length - 1) {
      setStep(step + 1);
      return;
    }
    setBusy(true);
    try {
      onCreated(
        await api<AgentView>('/app/agents', { method: 'POST', body: JSON.stringify(body()) }),
      );
    } catch (e) {
      const found = issuesOf(e);
      if (found) {
        setIssues(found);
        setStep(2);
      }
      setError(failure(e, t('failures.create')));
      setBusy(false);
    }
  }

  const last = step === steps.length - 1;
  const footer = confirmingClose ? (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span className="text-sm text-zinc-700">{t('wizard.confirmDiscard')}</span>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setConfirmingClose(false)}
          className={buttonClass('secondary')}
        >
          {t('wizard.keepEditing')}
        </button>
        <button type="button" onClick={onClose} className={buttonClass('danger')}>
          {t('wizard.discard')}
        </button>
      </div>
    </div>
  ) : (
    <div className="flex items-center justify-between gap-3">
      <span className="text-xs text-zinc-500">
        {t('wizard.stepCounter', { step: step + 1, total: steps.length })}
      </span>
      <div className="flex gap-2">
        {step > 0 ? (
          <button
            type="button"
            onClick={() => setStep(step - 1)}
            disabled={busy}
            className={buttonClass('secondary')}
          >
            {t('wizard.back')}
          </button>
        ) : (
          <button type="button" onClick={requestClose} className={buttonClass('secondary')}>
            {t('wizard.cancel')}
          </button>
        )}
        <button
          type="submit"
          form="create-agent-step"
          disabled={
            !values ||
            busy ||
            (step === 0 && !chosen) ||
            (last && preview?.compiled.errors.length !== 0)
          }
          className={buttonClass('primary')}
        >
          {busy
            ? t('wizard.busy')
            : last
              ? t('wizard.create')
              : step === 2
                ? t('wizard.viewPreview')
                : t('wizard.next')}
        </button>
      </div>
    </div>
  );

  // Formulário e prévia são longos: modal largo, com índice das perguntas ao lado do formulário.
  const wide = step >= 2;
  const ready = values && models && functions;

  return (
    <Modal
      title={t('wizard.title')}
      description={steps[step]!.description}
      header={<Stepper steps={steps} current={step} />}
      footer={footer}
      onRequestClose={requestClose}
      size={wide ? 'lg' : 'md'}
      bodyClassName={
        step === 2 && ready && form ? 'flex overflow-hidden' : 'overflow-y-auto px-6 py-5'
      }
    >
      {error && step !== 2 && (
        <Alert tone="error" className="mb-5">
          {error}
        </Alert>
      )}
      {!ready ? (
        !error && <Loading />
      ) : (
        <form id="create-agent-step" key={step} onSubmit={submit} className="contents">
          <fieldset disabled={busy} className="contents">
            {step === 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                {functions.map((fn) => {
                  const active = chosen === fn.code;
                  return (
                    <button
                      key={fn.code}
                      type="button"
                      aria-pressed={active}
                      onClick={() => choose(fn.code)}
                      className={`flex gap-3 rounded-2xl border p-4 text-left transition-all ${
                        active
                          ? 'border-brand-500 bg-brand-50/50 ring-1 ring-brand-500'
                          : 'border-zinc-200 hover:-translate-y-0.5 hover:border-zinc-300 hover:shadow-sm'
                      }`}
                    >
                      <span
                        className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${
                          active ? 'bg-brand-600 text-white' : 'bg-brand-50 text-brand-600'
                        }`}
                      >
                        <BotIcon className="size-5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-zinc-900">{fn.name}</span>
                          {active && (
                            <span className="flex size-5 items-center justify-center rounded-full bg-brand-600 text-white">
                              <CheckIcon className="size-3.5" />
                            </span>
                          )}
                        </span>
                        <span className="mt-1 block text-xs leading-relaxed text-zinc-600">
                          {fn.description}
                        </span>
                      </span>
                    </button>
                  );
                })}
                {functions.length === 0 && <Alert tone="warning">{t('wizard.noFunctions')}</Alert>}
              </div>
            )}
            {step === 1 && (
              <div className="space-y-5">
                <IdentityFields values={values} set={set} autoFocus />
                <ModelFields values={values} set={set} models={models} />
                {models.length === 1 && (
                  <p className="text-xs text-zinc-500">
                    {t('wizard.singleModel', {
                      credits: t('model.credits', { count: models[0]!.creditsPerResponse }),
                    })}
                  </p>
                )}
              </div>
            )}
            {step === 2 && form && (
              <>
                <aside className="hidden w-64 shrink-0 space-y-4 overflow-y-auto border-r border-zinc-200 bg-zinc-50/70 p-4 md:block">
                  <BehaviorMeter form={form} answers={answers} agentName={values.name} />
                  <FunctionFormOutline form={form} answers={answers} issues={issues} />
                </aside>
                <div className="min-w-0 flex-1 space-y-5 overflow-y-auto bg-zinc-50/40 px-4 py-5 sm:px-6">
                  {error && <Alert tone="error">{error}</Alert>}
                  <div className="md:hidden">
                    <BehaviorMeter form={form} answers={answers} agentName={values.name} />
                  </div>
                  <FunctionForm
                    key={chosen}
                    form={form}
                    answers={answers}
                    onChange={setAnswers}
                    issues={issues}
                    agents={transferAgents}
                    assist={assist}
                  />
                </div>
              </>
            )}
            {step === 3 && preview && <FunctionPreviewView preview={preview} />}
          </fieldset>
        </form>
      )}
    </Modal>
  );
}
