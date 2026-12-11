'use client';

import type { NotificationRuleView } from '@gptmaker/contracts';
import { NOTIFICATION_RULE_TYPES, type NotificationRuleType } from '@gptmaker/contracts';
import { useEffect, useState } from 'react';
import { BellIcon } from '@/components/icons';
import { Modal } from '@/components/modal';
import {
  Alert,
  Badge,
  buttonClass,
  Card,
  EmptyState,
  Loading,
  Spinner,
  Switch,
} from '@/components/ui';
import { Field, inputClass } from '@/app/app/agents/agent-fields';
import {
  EMPTY_RULE_FORM,
  RULE_TYPE_LABELS,
  type RuleForm,
  type RuleLocale,
  describeRule,
  formFromRule,
  notificationRulesApi,
  parseRuleForm,
  placeholderHint,
  previewText,
  toUpdateInput,
} from '@/lib/notification-rules';
import { ApiRequestError } from '@/lib/platform-session';
import { useAdmin, useOperator } from '../admin-provider';

const LOCALES: Array<{ id: RuleLocale; label: string }> = [
  { id: 'pt-BR', label: 'Português' },
  { id: 'en', label: 'Inglês' },
  { id: 'es', label: 'Espanhol' },
];

function failure(e: unknown, fallback: string): string {
  return e instanceof ApiRequestError && !e.code.startsWith('HTTP_') ? e.message : fallback;
}

/** Quantos portais a regra alcançaria agora, com o tipo e os dias do formulário. */
function ReachNote({ form, ruleId }: { form: RuleForm; ruleId?: string }) {
  const { api } = useAdmin();
  // A contagem leva a chave do que foi consultado: ao mudar tipo ou dias, a anterior some sozinha.
  const [reach, setReach] = useState<{ key: string; count: number } | null>(null);
  const days = /^\d+$/.test(form.days.trim()) ? Number(form.days) : null;
  const key = `${form.type}:${days}`;

  useEffect(() => {
    if (days === null) return;
    let cancelled = false;
    notificationRulesApi
      .preview(api, form.type, days, ruleId)
      .then((value) => !cancelled && setReach({ key, count: value.eligibleTenants }))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, form.type, days, ruleId, key]);

  if (days === null || reach?.key !== key) return null;
  return (
    <p className="text-xs text-zinc-600">
      Com esses dias, a regra alcançaria <strong>{reach.count}</strong>{' '}
      {reach.count === 1 ? 'portal' : 'portais'} agora.
    </p>
  );
}

function RuleModal({
  rule,
  onClose,
  onSaved,
}: {
  rule: NotificationRuleView | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { api } = useAdmin();
  const [form, setForm] = useState<RuleForm>(rule ? formFromRule(rule) : EMPTY_RULE_FORM);
  const [lang, setLang] = useState<RuleLocale>('pt-BR');
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  async function save() {
    const parsed = parseRuleForm(form);
    if (!parsed.ok) {
      setErrors(parsed.errors);
      return;
    }
    setSaving(true);
    setErrors([]);
    try {
      if (rule) await notificationRulesApi.update(api, rule.id, toUpdateInput(parsed.value));
      else await notificationRulesApi.create(api, parsed.value);
      onSaved();
    } catch (e) {
      setErrors([failure(e, 'Não foi possível salvar a regra. Tente de novo.')]);
      setSaving(false);
    }
  }

  const text = form.messages[lang];

  return (
    <Modal
      title={rule ? 'Editar regra' : 'Nova regra'}
      size="md"
      onRequestClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={buttonClass('secondary')}>
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className={buttonClass('primary')}
          >
            {saving && <Spinner className="size-4" />}
            Salvar
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {errors.length > 0 && (
          <Alert tone="error">
            {errors.map((error) => (
              <p key={error}>{error}</p>
            ))}
          </Alert>
        )}
        <Field label="Tipo">
          <select
            value={form.type}
            disabled={rule !== null}
            onChange={(e) => setForm({ ...form, type: e.target.value as NotificationRuleType })}
            className={inputClass}
          >
            {NOTIFICATION_RULE_TYPES.map((type) => (
              <option key={type} value={type}>
                {RULE_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label={
            form.type === 'TRIAL_ACTIVATION'
              ? 'Dias desde a instalação'
              : 'Dias antes do vencimento'
          }
        >
          <input
            value={form.days}
            onChange={(e) => setForm({ ...form, days: e.target.value })}
            inputMode="numeric"
            className={inputClass}
          />
        </Field>
        <ReachNote form={form} ruleId={rule?.id} />
        <div role="tablist" aria-label="Idioma do texto" className="flex gap-2">
          {LOCALES.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={lang === id}
              onClick={() => setLang(id)}
              className={buttonClass(lang === id ? 'primary' : 'secondary', 'sm')}
            >
              {label}
              {id === 'pt-BR' ? ' *' : ''}
            </button>
          ))}
        </div>
        <Field
          label={`Texto em ${LOCALES.find((l) => l.id === lang)?.label.toLowerCase()}`}
          hint={`Marcadores: ${placeholderHint(form.type)}. Sem o idioma, o portal recebe o texto em português.`}
        >
          <textarea
            value={text}
            onChange={(e) =>
              setForm({ ...form, messages: { ...form.messages, [lang]: e.target.value } })
            }
            rows={4}
            className={inputClass}
          />
        </Field>
        {text.trim() && (
          <div className="rounded-lg bg-zinc-50 p-3 text-sm text-zinc-700">
            <p className="mb-1 text-xs font-medium text-zinc-500">Prévia (valores de exemplo)</p>
            {previewText(text)}
          </div>
        )}
        <label className="flex items-center gap-2 text-sm text-zinc-800">
          <Switch
            checked={form.enabled}
            onChange={(enabled) => setForm({ ...form, enabled })}
            label="Regra ativa"
          />
          Regra ativa
        </label>
      </div>
    </Modal>
  );
}

/** Avisos automáticos (spec automatic-notifications): regras globais de texto e prazo. */
export function NotificationRules() {
  const { api } = useAdmin();
  const operator = useOperator();
  const isAdmin = operator.role === 'ADMIN';
  const [rules, setRules] = useState<NotificationRuleView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<NotificationRuleView | 'new' | null>(null);
  const [deleting, setDeleting] = useState<NotificationRuleView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Contador de recarga: o efeito busca de novo depois de uma escrita.
  const [version, setVersion] = useState(0);
  const reload = () => setVersion((value) => value + 1);

  useEffect(() => {
    let cancelled = false;
    notificationRulesApi
      .list(api)
      .then((value) => {
        if (cancelled) return;
        setRules(value);
        setError(null);
      })
      .catch(
        (e: unknown) => !cancelled && setError(failure(e, 'Não foi possível carregar as regras.')),
      );
    return () => {
      cancelled = true;
    };
  }, [api, version]);

  async function toggle(rule: NotificationRuleView, enabled: boolean) {
    setBusy(rule.id);
    setError(null);
    try {
      const { messages, days } = rule;
      await notificationRulesApi.update(api, rule.id, { messages, days, enabled });
      reload();
    } catch (e) {
      setError(failure(e, 'Não foi possível alterar a regra.'));
    } finally {
      setBusy(null);
    }
  }

  async function remove(rule: NotificationRuleView) {
    setBusy(rule.id);
    setError(null);
    try {
      await notificationRulesApi.remove(api, rule.id);
      setDeleting(null);
      reload();
    } catch (e) {
      setDeleting(null);
      setError(failure(e, 'Não foi possível excluir a regra.'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-500">
          Avisos enviados sozinhos aos administradores dos portais. Cada regra sai uma vez por
          portal (o vencimento, uma vez por período). Para desligar uma regra em um portal, use a
          ficha do portal.
        </p>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setEditing('new')}
            className={buttonClass('primary')}
          >
            Nova regra
          </button>
        )}
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      {!rules && !error && <Loading />}
      {rules && rules.length === 0 && (
        <EmptyState
          icon={<BellIcon className="size-6" />}
          title="Nenhuma regra cadastrada"
          description="Crie uma regra para avisar sozinho quem não ativou o trial ou quem está perto do vencimento."
        />
      )}
      {rules && rules.length > 0 && (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50 text-xs text-zinc-500">
              <tr>
                <th className="px-4 py-3 font-medium">Regra</th>
                <th className="px-4 py-3 font-medium">Quando</th>
                <th className="px-4 py-3 font-medium">Idiomas</th>
                <th className="px-4 py-3 font-medium">Ativa</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {rules.map((rule) => (
                <tr key={rule.id}>
                  <td className="px-4 py-3 font-medium text-zinc-900">
                    {RULE_TYPE_LABELS[rule.type]}
                  </td>
                  <td className="px-4 py-3 text-zinc-700">{describeRule(rule.type, rule.days)}</td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1.5">
                      <Badge tone="brand">pt-BR</Badge>
                      {rule.messages.en && <Badge tone="zinc">en</Badge>}
                      {rule.messages.es && <Badge tone="zinc">es</Badge>}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Switch
                      checked={rule.enabled}
                      disabled={!isAdmin || busy === rule.id}
                      onChange={(value) => void toggle(rule, value)}
                      label={`Ativar ${RULE_TYPE_LABELS[rule.type]} de ${rule.days} dias`}
                    />
                  </td>
                  <td className="px-4 py-3 text-right">
                    {isAdmin && (
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setEditing(rule)}
                          aria-label={`Editar ${RULE_TYPE_LABELS[rule.type]} de ${rule.days} dias`}
                          className={buttonClass('ghost', 'sm')}
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleting(rule)}
                          aria-label={`Excluir ${RULE_TYPE_LABELS[rule.type]} de ${rule.days} dias`}
                          className={buttonClass('ghost', 'sm')}
                        >
                          Excluir
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {editing && (
        <RuleModal
          rule={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
      {deleting && (
        <Modal
          title="Excluir regra"
          description={`${RULE_TYPE_LABELS[deleting.type]} (${describeRule(deleting.type, deleting.days)}). Os portais deixam de recebê-la e as exceções por portal são apagadas.`}
          onRequestClose={() => setDeleting(null)}
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleting(null)}
                className={buttonClass('secondary')}
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void remove(deleting)}
                disabled={busy === deleting.id}
                className={buttonClass('danger')}
              >
                {busy === deleting.id && <Spinner className="size-4" />}
                Excluir
              </button>
            </div>
          }
        >
          <p className="text-sm text-zinc-600">Os avisos já enviados não são afetados.</p>
        </Modal>
      )}
    </div>
  );
}
