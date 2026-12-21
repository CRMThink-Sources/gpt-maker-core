import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddTrainingModal } from './add-training-modal';

const api = vi.fn();
vi.mock('../../../session-provider', () => ({
  useAppSession: () => ({ session: { canManage: true }, api: (...a: unknown[]) => api(...a) }),
}));

beforeEach(() => api.mockReset());
afterEach(cleanup);

describe('AddTrainingModal vindo de uma lacuna', () => {
  it('mostra a pergunta, só oferece texto e devolve o treinamento criado', async () => {
    api.mockResolvedValue({ id: 'tr1' });
    const onCreated = vi.fn();
    render(
      <AddTrainingModal
        agentId="ag1"
        mediaAllowed
        context={{ question: 'Vocês entregam em Manaus?' }}
        onClose={() => undefined}
        onCreated={onCreated}
      />,
    );

    expect(screen.getByText('Vocês entregam em Manaus?')).toBeTruthy();
    expect(screen.queryByRole('radiogroup')).toBeNull();

    fireEvent.change(screen.getByRole('textbox', { name: /texto/i }), {
      target: { value: 'Entregamos em todo o Brasil.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ id: 'tr1' }));
    expect(JSON.parse(api.mock.calls[0]![1].body)).toMatchObject({
      type: 'TEXT',
      text: 'Entregamos em todo o Brasil.',
    });
  });
});
