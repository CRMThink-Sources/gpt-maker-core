import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TenantAgentList } from './agent-list';

afterEach(cleanup);

describe('lista de agentes do portal (backoffice)', () => {
  it('o nome de cada agente leva à visão do agente daquele portal', () => {
    render(
      <TenantAgentList
        tenantId="t1"
        agents={[
          {
            id: 'a1',
            name: 'Atendente',
            gptmakerAgentId: null,
            engine: 'internal',
            status: 'ACTIVE',
            inactiveReason: null,
            model: 'Mini interno',
          },
          {
            id: 'a2',
            name: 'Vendas',
            gptmakerAgentId: 'gm-2',
            engine: 'gptmaker',
            status: 'INACTIVE',
            inactiveReason: 'sem créditos',
            model: null,
          },
        ]}
      />,
    );
    expect(screen.getByRole('link', { name: 'Atendente' }).getAttribute('href')).toBe(
      '/admin/tenants/t1/agents/a1',
    );
    expect(screen.getByRole('link', { name: 'Vendas' }).getAttribute('href')).toBe(
      '/admin/tenants/t1/agents/a2',
    );
    expect(screen.getByText('Inativo · sem créditos')).toBeTruthy();
  });
});
