import type { EngineKind } from '@gptmaker/contracts';
import { Badge } from '@/components/ui';
import { GptMakerAgentLink } from './gptmaker-link';

/** Rótulo do motor do agente para o backoffice. */
export const ENGINE_LABEL: Record<EngineKind, string> = {
  gptmaker: 'GPTMaker',
  internal: 'Motor interno',
};

/**
 * Onde o agente responde: agente do GPTMaker mostra o id com link para o painel de lá; agente de
 * motor interno não tem espelho no GPTMaker e mostra só o motor (spec internal-engine).
 */
export function AgentEngine({
  engine,
  gptmakerAgentId,
}: {
  engine: EngineKind;
  gptmakerAgentId: string | null;
}) {
  if (engine === 'internal' || !gptmakerAgentId) {
    return <Badge tone="brand">{ENGINE_LABEL.internal}</Badge>;
  }
  return <GptMakerAgentLink id={gptmakerAgentId} />;
}
