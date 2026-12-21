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
  isInitial: false,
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
  inactivityRules: null,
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

describe('seção de inatividade por motor', () => {
  it('aparece para modelo interno', () => {
    render(<Harness engine="internal" modelId="interno" />);
    expect(screen.getByRole('tab', { name: /Inatividade/ })).toBeTruthy();
  });

  it('fica fora para o motor do GPTMaker', () => {
    render(<Harness engine="gptmaker" modelId="gpt" />);
    expect(screen.queryByRole('tab', { name: /Inatividade/ })).toBeNull();
  });

  it('trocar para o motor do GPTMaker com a aba aberta volta ao modelo, sem tela em branco', () => {
    render(<Harness engine="internal" modelId="interno" start="inactivity" />);
    expect(screen.getByRole('tab', { name: /Inatividade/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('tab', { name: /Modelo de IA/ }));
    fireEvent.click(screen.getByRole('radio', { name: /GPT Mini/ }));
    expect(screen.queryByRole('tab', { name: /Inatividade/ })).toBeNull();
    expect(screen.getByRole('tab', { name: /Modelo de IA/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  it('degrau inválido bloqueia o salvamento e abre a aba com o erro', async () => {
    const onSubmit = vi.fn<(values: AgentFormValues) => Promise<void>>(async () => {});
    render(<Harness engine="internal" modelId="interno" start="model" onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('tab', { name: /Inatividade/ }));
    fireEvent.click(screen.getByText('Adicionar degrau'));
    fireEvent.click(screen.getByRole('tab', { name: /Modelo de IA/ }));
    // Mensagem vazia no degrau: não salva e leva à aba com o problema.
    fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: /Inatividade/ }).getAttribute('aria-selected')).toBe(
        'true',
      ),
    );
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/prazo de 1 a 1440 minutos/);
  });

  it('com motor do GPTMaker os degraus editados não são enviados', async () => {
    const onSubmit = vi.fn<(values: AgentFormValues) => Promise<void>>(async () => {});
    render(<Harness engine="internal" modelId="interno" onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('tab', { name: /Inatividade/ }));
    fireEvent.click(screen.getByText('Adicionar degrau'));
    fireEvent.click(screen.getByRole('tab', { name: /Modelo de IA/ }));
    fireEvent.click(screen.getByRole('radio', { name: /GPT Mini/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ modelId: 'gpt', inactivityRules: null });
  });
});
