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

  it('escolher modelo de outro motor mostra o aviso e exige confirmação para salvar', async () => {
    const onSubmit = vi.fn(async () => {});
    render(<Harness engine="gptmaker" modelId="gpt" onSubmit={onSubmit} />);
    expect(screen.queryByRole('status')).toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: /Modelo Interno/ }));
    const alert = screen.getByRole('status');
    expect(alert.textContent).toContain('Trocar o modelo muda o motor do atendente');

    const save = screen.getByRole('button', { name: 'Salvar alterações' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.click(screen.getByRole('checkbox', { name: /quero trocar de motor/ }));
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ modelId: 'interno', confirmEngineSwitch: true }),
    );
  });

  it('voltar ao modelo do mesmo motor tira o aviso e não envia confirmação', async () => {
    const onSubmit = vi.fn(async (_values: AgentFormValues) => {});
    render(<Harness engine="gptmaker" modelId="gpt" onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('radio', { name: /Modelo Interno/ }));
    expect(screen.getByRole('status')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /GPT Mini/ }));
    expect(screen.queryByRole('status')).toBeNull();

    fireEvent.change(screen.getByPlaceholderText('Ex.: Ana, da Loja Exemplo'), {
      target: { value: 'Ana Souza' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).not.toHaveProperty('confirmEngineSwitch');
  });

  it('a confirmação vale só para o modelo confirmado: escolher outra vez exige confirmar de novo', () => {
    render(<Harness engine="gptmaker" modelId="gpt" />);
    fireEvent.click(screen.getByRole('radio', { name: /Modelo Interno/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /quero trocar de motor/ }));
    fireEvent.click(screen.getByRole('radio', { name: /GPT Mini/ }));
    fireEvent.click(screen.getByRole('radio', { name: /Modelo Interno/ }));

    const checkbox = screen.getByRole('checkbox', {
      name: /quero trocar de motor/,
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
  });

  it('trocar entre modelos do mesmo motor não pede confirmação', () => {
    const sameEngine = [model('a', 'Modelo A', 'internal'), model('b', 'Modelo B', 'internal')];
    render(
      <I18nProvider>
        <AgentForm
          initial={initialFor('a')}
          models={sameEngine}
          currentModel={{ id: 'a', code: 'a', displayName: 'Modelo A', creditsPerResponse: 1 }}
          engine="internal"
          readOnly={false}
          onSubmit={async () => {}}
          section="model"
          onSectionChange={() => {}}
        />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole('radio', { name: /Modelo B/ }));
    expect(screen.queryByRole('status')).toBeNull();
  });
});
