import type { AdminTenantRow, BroadcastAudienceRow } from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import { ApiRequestError } from '@/lib/platform-session';
import { NewBroadcast } from './new-broadcast';

const api = vi.fn();
/** Estável entre renders, como o `api` do provider real (`useMemo`). */
const stableApi = (...args: unknown[]) => api(...args);
let role: 'ADMIN' | 'SUPPORT' = 'ADMIN';
vi.mock('../admin-provider', () => ({
  useAdmin: () => ({ api: stableApi }),
  useOperator: () => ({ id: 'op1', email: 'op@x.com', name: 'Op', role }),
}));

const portal = (id: string, locale: 'pt-BR' | 'en' | 'es' = 'pt-BR'): AdminTenantRow => ({
  id,
  domain: `${id}.bitrix24.com.br`,
  tenantCode: id,
  installationId: id,
  status: 'ACTIVE',
  locale,
  isPartner: false,
  subscription: null,
  balance: { trial: 0, plan: 0, extra: 0, total: 0 },
  agents: { active: 0, total: 0 },
  lastMessageAt: null,
  installedAt: '2026-12-01T10:00:00.000Z',
});

const audienceRow = (
  id: string,
  locale: 'pt-BR' | 'en' | 'es' = 'pt-BR',
): BroadcastAudienceRow => ({
  id,
  domain: `${id}.bitrix24.com.br`,
  tenantCode: id,
  locale,
  installedAt: '2026-12-01T10:00:00.000Z',
  subscriptionStatus: null,
});

/** Resposta da API por rota; o corpo enviado fica em `sent`. */
let tenants: AdminTenantRow[] = [];
let audience: BroadcastAudienceRow[] = [];
const sent: Array<{ path: string; body: Record<string, unknown> }> = [];
/** Falha única do próximo envio da campanha (o corpo é registrado mesmo assim). */
let failNext: Error | null = null;

function route(path: string, init?: RequestInit) {
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  sent.push({ path, body });
  if (path === '/admin/notifications/broadcasts' && failNext) {
    const error = failNext;
    failNext = null;
    return Promise.reject(error);
  }
  if (path.startsWith('/admin/tenants?')) return Promise.resolve(tenants);
  if (path === '/admin/notifications/audience/preview') {
    return Promise.resolve({ total: audience.length, tenants: audience });
  }
  if (path === '/admin/notifications/broadcasts') {
    return Promise.resolve({
      id: 'b1',
      title: body.title,
      tenantCount: (body.tenantIds as string[]).length,
    });
  }
  return Promise.reject(new Error(`rota inesperada ${path}`));
}

function renderScreen(onSent = vi.fn()) {
  render(
    <I18nProvider>
      <NewBroadcast onSent={onSent} />
    </I18nProvider>,
  );
  return onSent;
}

async function addByHand(...ids: string[]) {
  tenants = ids.map((id) => portal(id));
  fireEvent.click(screen.getByRole('button', { name: 'Escolher portais' }));
  fireEvent.change(screen.getByLabelText('Buscar portal'), { target: { value: 'b24' } });
  fireEvent.click(screen.getByRole('button', { name: 'Buscar' }));
  for (const id of ids) {
    fireEvent.click(await screen.findByRole('button', { name: `Adicionar ${id}.bitrix24.com.br` }));
  }
}

function fillMessage(title = 'Ativar o trial', text = 'Ative o seu trial.') {
  fireEvent.change(screen.getByLabelText(/Título/), { target: { value: title } });
  fireEvent.change(screen.getByLabelText(/Português \(obrigatório\)/), { target: { value: text } });
}

const review = () => screen.getByRole('button', { name: 'Revisar e enviar' });

describe('Nova campanha de notificação', () => {
  beforeEach(() => {
    role = 'ADMIN';
    tenants = [];
    audience = [];
    sent.length = 0;
    failNext = null;
    api.mockReset();
    api.mockImplementation(route);
  });
  afterEach(cleanup);

  it('mostra por que o envio está bloqueado até haver título, texto e portais', async () => {
    renderScreen();
    expect((review() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Informe o título (uso interno).')).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Título/), { target: { value: 'Ativar' } });
    expect(screen.getByText('Escreva o texto em português.')).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Português \(obrigatório\)/), {
      target: { value: 'Olá' },
    });
    expect(screen.getByText('Escolha ao menos um portal.')).toBeTruthy();
    expect((review() as HTMLButtonElement).disabled).toBe(true);

    await addByHand('acme');
    expect((review() as HTMLButtonElement).disabled).toBe(false);
  });

  it('quem não é ADMIN vê o botão desativado e o motivo', async () => {
    role = 'SUPPORT';
    renderScreen();
    fillMessage();
    await addByHand('acme');

    expect((review() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Só administradores disparam campanhas.')).toBeTruthy();
  });

  it('antes de enviar mostra o resumo e o texto; só envia depois de confirmar', async () => {
    const onSent = renderScreen();
    fillMessage();
    await addByHand('acme', 'globex');

    fireEvent.click(review());
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/2 portais/)).toBeTruthy();
    expect(within(dialog).getByText(/ThinkFlow AI: Ative o seu trial\./)).toBeTruthy();
    expect(sent.some((s) => s.path === '/admin/notifications/broadcasts')).toBe(false);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar para 2 portais' }));
    await waitFor(() => expect(onSent).toHaveBeenCalledOnce());

    const create = sent.find((s) => s.path === '/admin/notifications/broadcasts')!;
    expect(create.body).toMatchObject({
      title: 'Ativar o trial',
      messages: { 'pt-BR': 'Ative o seu trial.' },
      tenantIds: ['acme', 'globex'],
      audienceMode: 'MANUAL',
    });
    expect(create.body.idempotencyKey).toEqual(expect.any(String));
    expect(onSent).toHaveBeenCalledWith(expect.stringContaining('2 portais'));
  });

  it('voltar da confirmação não envia nada', async () => {
    renderScreen();
    fillMessage();
    await addByHand('acme');
    fireEvent.click(review());
    fireEvent.click(await screen.findByRole('button', { name: 'Voltar' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent.some((s) => s.path === '/admin/notifications/broadcasts')).toBe(false);
  });

  const trialChip = () => screen.getByRole('button', { name: 'Instalou e não ativou o trial' });
  const previews = () => sent.filter((s) => s.path === '/admin/notifications/audience/preview');

  it('o atalho "instalou e não ativou o trial" filtra ao vivo e monta a lista', async () => {
    audience = [audienceRow('acme'), audienceRow('globex'), audienceRow('initech')];
    renderScreen();
    fireEvent.click(trialChip());

    expect(await screen.findByText('3 portais no público')).toBeTruthy();
    expect(previews()).toHaveLength(1);
    expect(previews()[0]!.body).toEqual({
      filter: { trialNotActivated: true, installedAtLeastDays: 1 },
    });

    // O operador ajusta a lista antes de enviar: tira um portal.
    fireEvent.click(screen.getByRole('button', { name: 'Remover globex.bitrix24.com.br' }));
    expect(screen.getByText('2 portais no público')).toBeTruthy();

    fillMessage();
    fireEvent.click(review());
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar para 2 portais' }));
    await waitFor(() =>
      expect(sent.some((s) => s.path === '/admin/notifications/broadcasts')).toBe(true),
    );
    expect(sent.find((s) => s.path === '/admin/notifications/broadcasts')!.body).toMatchObject({
      tenantIds: ['acme', 'initech'],
      audienceMode: 'FILTER',
      audienceFilter: { trialNotActivated: true, installedAtLeastDays: 1 },
    });
  });

  it('sem nenhum critério não consulta o servidor e orienta a escolher um atalho', async () => {
    renderScreen();

    expect(screen.getByText(/Escolha um atalho/)).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(sent).toEqual([]);
  });

  it('desligar o atalho esvazia a lista e bloqueia o envio', async () => {
    audience = [audienceRow('acme')];
    renderScreen();
    fillMessage();
    fireEvent.click(trialChip());
    await screen.findByText('1 portal no público');
    expect((review() as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(trialChip());
    expect(screen.queryByText('1 portal no público')).toBeNull();
    expect((review() as HTMLButtonElement).disabled).toBe(true);
  });

  it('portal removido continua fora quando o filtro muda e volta com "Restaurar removidos"', async () => {
    audience = [audienceRow('acme'), audienceRow('globex')];
    renderScreen();
    fireEvent.click(trialChip());
    await screen.findByText('2 portais no público');
    fireEvent.click(screen.getByRole('button', { name: 'Remover globex.bitrix24.com.br' }));

    fireEvent.click(screen.getByRole('button', { name: 'Saldo zerado' }));
    await waitFor(() => expect(previews()).toHaveLength(2));
    expect(await screen.findByText('1 portal no público')).toBeTruthy();
    expect(screen.queryByText('globex.bitrix24.com.br', { exact: false })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Restaurar removidos' }));
    expect(screen.getByText('2 portais no público')).toBeTruthy();
  });

  it('copiar os portais do filtro leva a lista para a escolha manual', async () => {
    audience = [audienceRow('acme'), audienceRow('globex')];
    renderScreen();
    fillMessage();
    fireEvent.click(trialChip());
    await screen.findByText('2 portais no público');
    fireEvent.click(screen.getByRole('button', { name: /Copiar os 2 portais/ }));

    expect(screen.getByText('Portais escolhidos (2)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remover acme.bitrix24.com.br' }));
    fireEvent.click(review());
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar para 1 portal' }));
    await waitFor(() =>
      expect(sent.some((s) => s.path === '/admin/notifications/broadcasts')).toBe(true),
    );
    const body = sent.find((s) => s.path === '/admin/notifications/broadcasts')!.body;
    expect(body).toMatchObject({ tenantIds: ['globex'], audienceMode: 'MANUAL' });
    expect(body).not.toHaveProperty('audienceFilter');
  });

  it('mostra o erro da consulta do filtro e não deixa enviar', async () => {
    api.mockImplementation((path: string, init?: RequestInit) =>
      path === '/admin/notifications/audience/preview'
        ? Promise.reject(new Error('rede'))
        : route(path, init),
    );
    renderScreen();
    fillMessage();
    fireEvent.click(trialChip());

    expect(await screen.findByText('Não foi possível buscar os portais do filtro.')).toBeTruthy();
    expect((review() as HTMLButtonElement).disabled).toBe(true);
  });

  it('"Mais filtros" abre os critérios avançados', async () => {
    audience = [audienceRow('acme')];
    renderScreen();
    fireEvent.click(screen.getByRole('button', { name: /Mais filtros/ }));
    fireEvent.change(screen.getByLabelText('Instalado há pelo menos (dias)'), {
      target: { value: '7' },
    });

    await screen.findByText('1 portal no público');
    expect(previews()[0]!.body).toEqual({ filter: { installedAtLeastDays: 7 } });
  });

  it('avisa quando o filtro achou mais portais do que cabem na campanha', async () => {
    audience = [audienceRow('acme')];
    api.mockImplementation((path: string, init?: RequestInit) =>
      path === '/admin/notifications/audience/preview'
        ? Promise.resolve({ total: 730, tenants: audience })
        : route(path, init),
    );
    renderScreen();
    fireEvent.click(trialChip());

    expect(await screen.findByText(/O filtro encontrou 730 portais/)).toBeTruthy();
  });

  it('na confirmação avisa quem receberá o texto em português por falta de tradução', async () => {
    audience = [audienceRow('acme'), audienceRow('globex', 'en'), audienceRow('initech', 'es')];
    renderScreen();
    fireEvent.click(trialChip());
    await screen.findByText('3 portais no público');
    fillMessage();
    fireEvent.click(screen.getByRole('tab', { name: 'Inglês' }));
    fireEvent.change(screen.getByLabelText(/Inglês \(opcional\)/), {
      target: { value: 'Activate your trial.' },
    });

    fireEvent.click(review());
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/1 em português, 1 em inglês, 1 em espanhol/)).toBeTruthy();
    expect(
      within(dialog).getByText(
        /1 portal não tem texto no idioma dele e recebe a mensagem em português/,
      ),
    ).toBeTruthy();
  });

  const keysSent = () =>
    sent
      .filter((s) => s.path === '/admin/notifications/broadcasts')
      .map((s) => s.body.idempotencyKey);

  it('falha no envio: mostra o motivo e o reenvio usa a mesma chave (sem duplicar)', async () => {
    failNext = new ApiRequestError(
      422,
      'BROADCAST_INVALID_TENANTS',
      'portal desinstalado: acme.bitrix24.com.br.',
    );
    const onSent = renderScreen();
    fillMessage();
    await addByHand('acme');

    fireEvent.click(review());
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar para 1 portal' }));
    expect(await screen.findByText('portal desinstalado: acme.bitrix24.com.br.')).toBeTruthy();
    expect(onSent).not.toHaveBeenCalled();

    fireEvent.click(review());
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar para 1 portal' }));
    await waitFor(() => expect(onSent).toHaveBeenCalledOnce());

    const keys = keysSent();
    expect(keys).toHaveLength(2);
    expect(typeof keys[0]).toBe('string');
    expect(keys[0]).toBe(keys[1]);
  });

  it('mudar o texto depois de uma falha gera uma chave nova', async () => {
    failNext = new Error('rede');
    const onSent = renderScreen();
    fillMessage();
    await addByHand('acme');

    fireEvent.click(review());
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar para 1 portal' }));
    expect(
      await screen.findByText('Não foi possível enviar a campanha. Tente de novo.'),
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Português \(obrigatório\)/), {
      target: { value: 'Texto novo.' },
    });
    fireEvent.click(review());
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar para 1 portal' }));
    await waitFor(() => expect(onSent).toHaveBeenCalledOnce());

    const keys = keysSent();
    expect(keys).toHaveLength(2);
    expect(typeof keys[0]).toBe('string');
    expect(typeof keys[1]).toBe('string');
    expect(keys[0]).not.toBe(keys[1]);
  });
});
