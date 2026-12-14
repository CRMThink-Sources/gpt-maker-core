'use client';

import {
  type AgentView,
  type AvailableModel,
  FUNCTION_MANAGED_SETTINGS,
  type UpdateAgentInput,
} from '@gptmaker/contracts';
import { useEffect, useState } from 'react';
import { Alert, Loading } from '@/components/ui';
import { useErrorMessage, useT } from '@/i18n';
import { errorMessage } from '@/lib/agents';
import { useAppSession } from '../../session-provider';
import { type AgentFormValues, initialValues } from '../agent-fields';
import { AgentForm, type SectionKey } from '../agent-form';
import { useAgent } from './agent-context';
import { CalendarCard } from './calendar-card';
import { CrmAccessCard } from './crm-access-card';
import { McpConnectionsCard } from './mcp-connections-card';

const MANAGED = new Set<string>(FUNCTION_MANAGED_SETTINGS);

/**
 * Só o que mudou e só o que a edição direta aceita: nome, avatar, modelo e settings operacionais.
 * Comportamento, tipo, tom e dados da empresa vêm da função do agente.
 */
function updateBody(values: AgentFormValues, agent: AgentView): UpdateAgentInput {
  const body: UpdateAgentInput = {};
  const name = values.name.trim();
  if (name !== agent.name) body.name = name;
  const avatarUrl = values.avatarUrl.trim() || null;
  if (avatarUrl !== agent.avatarUrl) body.avatarUrl = avatarUrl;
  if (values.modelId !== agent.model.id) body.modelId = values.modelId;
  const settings = Object.fromEntries(
    Object.entries(values.settings).filter(
      ([key, value]) =>
        !MANAGED.has(key) &&
        value !== undefined &&
        value !== agent.settings[key as keyof AgentView['settings']],
    ),
  );
  if (Object.keys(settings).length) body.settings = settings;
  if (JSON.stringify(values.businessHours) !== JSON.stringify(agent.businessHours)) {
    body.businessHours = values.businessHours;
  }
  const outOfHoursMessage = values.outOfHoursMessage.trim() || null;
  if (outOfHoursMessage !== agent.outOfHoursMessage) body.outOfHoursMessage = outOfHoursMessage;
  if (values.outOfHoursTransfer !== agent.outOfHoursTransfer) {
    body.outOfHoursTransfer = values.outOfHoursTransfer;
  }
  if (JSON.stringify(values.inactivityRules) !== JSON.stringify(agent.inactivityRules)) {
    body.inactivityRules = values.inactivityRules;
  }
  return body;
}

/** Aba Configurações: dados, modelo e regras de atendimento do agente. */
export default function AgentSettingsPage() {
  const { session, api } = useAppSession();
  const { agent, setAgent } = useAgent();
  const t = useT('agentDetail');
  const translateError = useErrorMessage('agentDetail');
  const [models, setModels] = useState<AvailableModel[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  // Remonta o formulário com os valores salvos.
  const [version, setVersion] = useState(0);
  const [section, setSection] = useState<SectionKey>('identity');

  useEffect(() => {
    let cancelled = false;
    api<{ models: AvailableModel[] }>('/app/models')
      .then(({ models: list }) => !cancelled && setModels(list))
      .catch(
        (e: unknown) =>
          !cancelled && setError(errorMessage(e, t('settings.modelsError'), translateError)),
      );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- o idioma não refaz a leitura
  }, [api]);

  async function save(values: AgentFormValues) {
    setError(null);
    setSaved(null);
    const body = updateBody(values, agent);
    if (Object.keys(body).length === 0) {
      setSaved(t('settings.nothingToSave'));
      return;
    }
    try {
      const updated = await api<AgentView>(`/app/agents/${agent.id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      setAgent(updated);
      setVersion((v) => v + 1);
      setSaved(t('settings.saved'));
    } catch (e) {
      setError(errorMessage(e, t('settings.saveError'), translateError));
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  return (
    <>
      {!session.canManage && (
        <Alert tone="warning" className="mb-6">
          {t('settings.readOnly')}
        </Alert>
      )}
      {error && (
        <Alert tone="error" className="mb-6">
          {error}
        </Alert>
      )}
      {saved && (
        <Alert tone="success" className="mb-6">
          {saved}
        </Alert>
      )}
      {models === null ? (
        !error && <Loading />
      ) : (
        <AgentForm
          key={version}
          initial={initialValues(agent, models)}
          models={models}
          currentModel={agent.model}
          engine={agent.engine}
          readOnly={!session.canManage || agent.status === 'OUT_OF_SYNC'}
          onSubmit={save}
          section={section}
          onSectionChange={setSection}
          mcp={<McpConnectionsCard />}
        />
      )}
      <CrmAccessCard />
      <CalendarCard />
    </>
  );
}
