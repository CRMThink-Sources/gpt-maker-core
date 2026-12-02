import { TeamGuideLanding } from '@/components/team-guide/team-guide-landing';
import { teamGuideMetadata } from '@/components/team-guide/team-guide-metadata';

// pt-BR vive na URL sem sufixo; en e es ficam em `[locale]` (spec agent-team-guide).
export const metadata = teamGuideMetadata('pt-BR');

export default function TeamGuidePage() {
  return <TeamGuideLanding locale="pt-BR" />;
}
