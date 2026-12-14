import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import type { AgentFormValues } from './agent-fields';
import { AgentForm, type SectionKey } from './agent-form';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const initial: AgentFormValues = {
  name: 'Ana',
  avatarUrl: '',
  modelId: 'm1',
  settings: {},
  businessHours: null,
  outOfHoursMessage: '',
  outOfHoursTransfer: true,
  inactivityRules: null,
};

function Harness({ mcp, onSubmit }: { mcp?: ReactNode; onSubmit?: () => Promise<void> }) {
  const [section, setSection] = useState<SectionKey>('identity');
  return (
    <I18nProvider>
      <AgentForm
        initial={initial}
        models={[]}
        currentModel={{ id: 'm1', code: 'm1', displayName: 'Modelo', creditsPerResponse: 1 }}
        readOnly={false}
        onSubmit={onSubmit ?? (async () => {})}
        section={section}
        onSectionChange={setSection}
        mcp={mcp}
      />
    </I18nProvider>
  );
}

const tabNames = () => screen.getAllByRole('tab').map((tab) => tab.textContent);

describe('AgentForm: menu das seções', () => {
  it('com o painel MCP, "Conexões MCP" vem logo abaixo de "Horário de funcionamento"', () => {
    render(<Harness mcp={<p>painel das conexões</p>} />);
    const names = tabNames();
    expect(names.at(-1)).toBe('Conexões MCP');
    expect(names.at(-2)).toBe('Horário de funcionamento');
  });

  it('sem o painel MCP (agente ainda não criado), o item não existe', () => {
    render(<Harness />);
    expect(tabNames()).not.toContain('Conexões MCP');
    expect(screen.queryByRole('tabpanel', { name: 'Conexões MCP', hidden: true })).toBeNull();
  });

  it('o painel só aparece ao abrir a seção e as outras seções saem de cena', () => {
    render(<Harness mcp={<p>painel das conexões</p>} />);
    // Painéis inativos ficam montados e ocultos; o que o usuário vê é o painel acessível.
    expect(screen.queryByRole('tabpanel', { name: 'Conexões MCP' })).toBeNull();
    expect(screen.getByRole('tabpanel', { name: 'Identidade' })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Conexões MCP' }));
    const panel = screen.getByRole('tabpanel', { name: 'Conexões MCP' });
    expect(panel.textContent).toContain('painel das conexões');
    expect(screen.getByRole('tab', { name: 'Conexões MCP' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(screen.queryByRole('tabpanel', { name: 'Identidade' })).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Identidade' }));
    expect(screen.queryByRole('tabpanel', { name: 'Conexões MCP' })).toBeNull();
  });

  it('o painel fica fora do formulário: Enter num campo dele não envia o agente', () => {
    const onSubmit = vi.fn(async () => {});
    render(
      <Harness
        onSubmit={onSubmit}
        mcp={
          <div>
            <input aria-label="campo do modal" />
          </div>
        }
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Conexões MCP' }));
    const field = screen.getByLabelText('campo do modal');
    expect(field.closest('form')).toBeNull();
    fireEvent.submit(field);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
