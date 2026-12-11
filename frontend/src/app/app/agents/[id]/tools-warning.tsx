'use client';

import type { AgentView } from '@gptmaker/contracts';
import { Alert } from '@/components/ui';
import { useT } from '@/i18n';

/**
 * Aviso de que o modelo do atendente não executa intenções e há intenções ativas (spec
 * agent-engine-tools): sem ele o cliente acharia que as ações funcionam. Some ao trocar o modelo ou
 * desativar as intenções, porque o servidor deixa de mandar `toolsWarning`.
 */
export function ToolsWarning({ warning }: { warning: AgentView['toolsWarning'] }) {
  const t = useT('agentDetail');
  if (!warning) return null;
  return (
    <Alert tone="warning" className="mb-6">
      {t('layout.toolsWarning', { count: warning.activeIntentions })}
    </Alert>
  );
}
