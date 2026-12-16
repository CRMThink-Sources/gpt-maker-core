import type { InactivityRules } from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '@/i18n';
import type { AgentFormValues } from './agent-fields';
import { InactivityFields, inactivityProblem } from './inactivity-fields';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

function Harness({
  initial,
  onValues,
}: {
  initial: InactivityRules | null;
  onValues?: (values: AgentFormValues) => void;
}) {
  const [values, setValues] = useState<AgentFormValues>({
    name: '',
    avatarUrl: '',
    modelId: '',
    settings: {},
    businessHours: null,
    outOfHoursMessage: '',
    outOfHoursTransfer: true,
    inactivityRules: initial,
  });
  onValues?.(values);
  return (
    <I18nProvider>
      <InactivityFields
        values={values}
        set={(key, value) => setValues((current) => ({ ...current, [key]: value }))}
      />
    </I18nProvider>
  );
}

const message = {
  afterMinutes: 10,
  action: 'SEND_MESSAGE' as const,
  message: 'Ainda está por aí?',
};

describe('InactivityFields', () => {
  it('sem degraus explica que o atendente não faz nada e oferece adicionar', () => {
    render(<Harness initial={null} />);
    expect(screen.getByText(/não faz nada quando o cliente some/)).toBeTruthy();
    expect(screen.getByText('Adicionar degrau')).toBeTruthy();
  });

  it('adiciona um degrau de mensagem com 10 minutos e o próximo 10 minutos depois', () => {
    let latest: AgentFormValues | undefined;
    render(<Harness initial={null} onValues={(v) => (latest = v)} />);
    fireEvent.click(screen.getByText('Adicionar degrau'));
    expect(latest?.inactivityRules).toEqual([
      { afterMinutes: 10, action: 'SEND_MESSAGE', message: '' },
    ]);
    fireEvent.click(screen.getByText('Adicionar degrau'));
    expect(latest?.inactivityRules?.[1]).toMatchObject({ afterMinutes: 20 });
  });

  it('edita o prazo e o texto do degrau', () => {
    let latest: AgentFormValues | undefined;
    render(<Harness initial={[message]} onValues={(v) => (latest = v)} />);
    fireEvent.change(screen.getByLabelText('Degrau 1: minutos'), { target: { value: '15' } });
    fireEvent.change(screen.getByLabelText('Degrau 1: mensagem'), { target: { value: 'Oi?' } });
    expect(latest?.inactivityRules).toEqual([
      { afterMinutes: 15, action: 'SEND_MESSAGE', message: 'Oi?' },
    ]);
  });

  it('trocar para transferir tira o texto e encerra a sequência', () => {
    let latest: AgentFormValues | undefined;
    render(<Harness initial={[message]} onValues={(v) => (latest = v)} />);
    fireEvent.change(screen.getByLabelText('Degrau 1: ação'), { target: { value: 'TRANSFER' } });
    expect(latest?.inactivityRules).toEqual([{ afterMinutes: 10, action: 'TRANSFER' }]);
    expect(screen.queryByText('Adicionar degrau')).toBeNull();
    expect(screen.getByText(/não há degrau depois dela/)).toBeTruthy();
  });

  it('para de oferecer degraus no máximo de três', () => {
    render(
      <Harness
        initial={[
          { ...message, afterMinutes: 5 },
          { ...message, afterMinutes: 10 },
          { ...message, afterMinutes: 15 },
        ]}
      />,
    );
    expect(screen.queryByText('Adicionar degrau')).toBeNull();
    expect(screen.getByText('Máximo de 3 degraus.')).toBeTruthy();
  });

  it('remover o último degrau volta a "sem degraus" (null)', () => {
    let latest: AgentFormValues | undefined;
    render(<Harness initial={[message]} onValues={(v) => (latest = v)} />);
    fireEvent.click(screen.getByLabelText('Degrau 1: remover'));
    expect(latest?.inactivityRules).toBeNull();
  });

  it('mostra o erro junto ao degrau com prazo fora de ordem', () => {
    render(<Harness initial={[message, { ...message, afterMinutes: 5 }]} />);
    expect(screen.getByRole('alert').textContent).toBe('os prazos devem ser crescentes');
  });
});

describe('inactivityProblem', () => {
  it('válido ou ausente não tem problema', () => {
    expect(inactivityProblem(null)).toBeNull();
    expect(inactivityProblem([message])).toBeNull();
  });

  it('mensagem vazia aponta o degrau', () => {
    expect(inactivityProblem([{ ...message, message: '  ' }])).toMatchObject({ index: 0 });
  });

  it('transferência antes de outro degrau aponta a transferência', () => {
    const problem = inactivityProblem([
      { afterMinutes: 5, action: 'TRANSFER' },
      { ...message, afterMinutes: 10 },
    ]);
    expect(problem).toEqual({ index: 0, message: 'a transferência deve ser o último degrau' });
  });
});
