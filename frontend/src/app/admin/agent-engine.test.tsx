import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentEngine } from './agent-engine';

afterEach(cleanup);

describe('AgentEngine (backoffice)', () => {
  it('agente do GPTMaker: mostra o id com link para o painel de lá', () => {
    render(<AgentEngine engine="gptmaker" gptmakerAgentId="gm-123" />);
    const link = screen.getByRole('link');
    expect(link.textContent).toContain('gm-123');
    expect(link.getAttribute('href')).toBe('https://app.gptmaker.ai/browse/agents/gm-123');
    expect(screen.queryByText('Motor interno')).toBeNull();
  });

  it('agente de motor interno: mostra o motor, sem link nem id', () => {
    render(<AgentEngine engine="internal" gptmakerAgentId={null} />);
    expect(screen.getByText('Motor interno')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('agente interno que já teve espelho continua indicado como interno', () => {
    render(<AgentEngine engine="internal" gptmakerAgentId="gm-123" />);
    expect(screen.getByText('Motor interno')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByText('gm-123')).toBeNull();
  });
});
