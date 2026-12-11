import type { AdminAuditEntry, AdminAuditPage } from '@gptmaker/contracts';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AdminAuditRoute from './page';

const api = vi.fn();
const stableApi = (...args: unknown[]) => api(...args);
vi.mock('../admin-provider', () => ({ useAdmin: () => ({ api: stableApi }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const entry = (over: Partial<AdminAuditEntry>): AdminAuditEntry => ({
  id: 'e1',
  createdAt: '2026-12-04T15:00:00.000Z',
  actor: { type: 'OPERATOR', id: 'op1', name: 'Maria' },
  tenant: { id: 't1', domain: 'acme.bitrix24.com.br' },
  action: 'agent.view',
  entityType: 'agent',
  entityId: 'a1',
  before: null,
  after: null,
  reason: null,
  traceId: null,
  ...over,
});

afterEach(cleanup);

describe('Auditoria: leitura de agente', () => {
  it('mostra a leitura do conteúdo de um agente com texto legível, e não o código da ação', async () => {
    api.mockImplementation((path: string) =>
      Promise.resolve(
        path.startsWith('/admin/audit')
          ? ({ items: [entry({})], nextCursor: null } satisfies AdminAuditPage)
          : [],
      ),
    );
    render(<AdminAuditRoute />);
    expect(await screen.findByText('Leu o conteúdo de um agente')).toBeTruthy();
    expect(screen.queryByText('agent.view')).toBeNull();
    expect(screen.getByText('Maria')).toBeTruthy();
    expect(screen.getByText('acme.bitrix24.com.br')).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Leitura de agentes' })).toBeTruthy();
  });

  it('mostra a leitura de conversas com texto legível', async () => {
    api.mockImplementation((path: string) =>
      Promise.resolve(
        path.startsWith('/admin/audit')
          ? ({
              items: [entry({ action: 'agent.chats.view' })],
              nextCursor: null,
            } satisfies AdminAuditPage)
          : [],
      ),
    );
    render(<AdminAuditRoute />);
    expect(await screen.findByText('Leu conversas de um agente')).toBeTruthy();
    expect(screen.queryByText('agent.chats.view')).toBeNull();
  });
});
