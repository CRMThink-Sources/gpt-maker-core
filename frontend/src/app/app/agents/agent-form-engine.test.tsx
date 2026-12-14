import type { AvailableModel, EngineKind } from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import type { AgentFormValues } from './agent-fields';
import { AgentForm, type SectionKey } from './agent-form';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const model = (id: string, name: string, engine: EngineKind): AvailableModel => ({
  id,
  code: id,
  displayName: name,
  description: null,
  creditsPerResponse: 1,
  isDefault: false,
  engine,
});
const models = [
  model('gpt', 'GPT Mini', 'gptmaker'),
  model('interno', 'Modelo Interno', 'internal'),
];

const initialFor = (modelId: string): AgentFormValues => ({
  name: 'Ana',
  avatarUrl: '',
  modelId,
  settings: {},
  businessHours: null,
  outOfHoursMessage: '',
  outOfHoursTransfer: true,
});

function Harness({
  engine,
  modelId,
  start = 'model',
  onSubmit = async () => {},
}: {
  engine: EngineKind;
  modelId: string;
  start?: SectionKey;
  onSubmit?: (values: AgentFormValues) => Promise<void>;
}) {
  const [section, setSection] = useState<SectionKey>(start);
  return (
    <I18nProvider>
      <AgentForm
        initial={initialFor(modelId)}
        models={models}
        currentModel={{ id: modelId, code: modelId, displayName: 'Atual', creditsPerResponse: 1 }}
        engine={engine}
        readOnly={false}
        onSubmit={onSubmit}
        section={section}
        onSectionChange={setSection}
      />
    </I18nProvider>
  );
}

describe('AgentForm: motor do agente', () => {
  it('agente do GPTMaker: sem avisos e com lembrete e agrupamento disponíveis', () => {
    render(<Harness engine="gptmaker" modelId="gpt" start="service" />);
    expect(screen.queryByText('O que o motor interno ainda não cobre')).toBeNull();
    const reminder = screen.getByRole('switch', { name: 'Lembrar o cliente' }) as HTMLButtonElement;
    expect(reminder.disabled).toBe(false);
  });

  it('agente interno: lista o que não é coberto e trava lembrete e agrupamento', () => {
    render(<Harness engine="internal" modelId="interno" start="service" />);
    expect(screen.getByText('O que o motor interno ainda não cobre')).toBeTruthy();
    expect(screen.getByText('Agenda')).toBeTruthy();
    expect(screen.getByText('Gatilhos')).toBeTruthy();
    const reminder = screen.getByRole('switch', { name: 'Lembrar o cliente' }) as HTMLButtonElement;
    expect(reminder.disabled).toBe(true);
    expect(reminder.getAttribute('aria-checked')).toBe('false');
    const grouping = screen.getByRole('combobox', {
      name: /Juntar mensagens/,
    }) as HTMLSelectElement;
    expect(grouping.disabled).toBe(true);
  });

  it('agente interno: o aviso cita agenda, MCP do cliente e gatilhos, mas não intenções nem CRM', () => {
    render(<Harness engine="internal" modelId="interno" start="service" />);
    const notice = screen.getByText('O que o motor interno ainda não cobre').parentElement!;
    expect(notice.textContent).toContain('Conexões MCP do cliente');
    expect(notice.textContent).toContain('Agenda');
    expect(notice.textContent).toContain('Gatilhos');
    // Intenções e acesso ao CRM funcionam no motor interno: não entram na lista.
    expect(notice.textContent).not.toMatch(/Intenç|CRM/);
  });

  it('escolher modelo de outro motor salva direto, sem pedir confirmação', async () => {
    const onSubmit = vi.fn(async (_values: AgentFormValues) => {});
    render(<Harness engine="gptmaker" modelId="gpt" onSubmit={onSubmit} />);

    fireEvent.click(screen.getByRole('radio', { name: /Modelo Interno/ }));

    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /trocar de motor/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ modelId: 'interno' });
  });
});
