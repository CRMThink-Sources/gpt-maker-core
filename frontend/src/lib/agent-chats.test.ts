import { describe, expect, it, vi } from 'vitest';
import {
  adminChatsBase,
  chatsClient,
  contactLabel,
  mergeById,
  mergeDialogs,
  portalChatsBase,
  prettyJson,
  proximityPercent,
} from './agent-chats';

describe('chatsClient', () => {
  it('monta as três rotas do portal, com cursor codificado', async () => {
    const api = vi.fn().mockResolvedValue({});
    const client = chatsClient(api, portalChatsBase('a1'));
    await client.dialogs();
    await client.dialogs('x y+/');
    await client.messages('chat 1', 'c2');
    await client.trace('chat1', 'm1');
    expect(api.mock.calls.map((c) => c[0])).toEqual([
      '/app/agents/a1/chats',
      '/app/agents/a1/chats?cursor=x%20y%2B%2F',
      '/app/agents/a1/chats/chat%201/messages?cursor=c2',
      '/app/agents/a1/chats/chat1/messages/m1/trace',
    ]);
  });

  it('adminTrace chama a rota do backoffice com o id da mensagem codificado', async () => {
    const api = vi.fn().mockResolvedValue({});
    await chatsClient(api, adminChatsBase('t1', 'a1')).adminTrace('chat1', 'm 1');
    expect(api).toHaveBeenCalledWith(
      '/admin/tenants/t1/agents/a1/chats/chat1/messages/m%201/trace',
    );
  });

  it('usa a base do backoffice com tenant e agente', () => {
    expect(adminChatsBase('t1', 'a1')).toBe('/admin/tenants/t1/agents/a1/chats');
  });
});

describe('helpers', () => {
  it('contactLabel cai para o identificador quando não há nome', () => {
    expect(contactLabel('Maria', 'chat1')).toBe('Maria');
    expect(contactLabel(null, 'chat1')).toBe('chat1');
    expect(contactLabel('  ', 'chat1')).toBe('chat1');
  });

  it('mergeById e mergeDialogs não repetem itens', () => {
    expect(mergeById([{ id: 'a' }], [{ id: 'a' }, { id: 'b' }])).toEqual([
      { id: 'a' },
      { id: 'b' },
    ]);
    expect(mergeDialogs([{ dialogId: 'a' }], [{ dialogId: 'a' }, { dialogId: 'b' }])).toHaveLength(
      2,
    );
  });

  it('proximityPercent converte distância em porcentagem limitada', () => {
    expect(proximityPercent(0.12)).toBe(88);
    expect(proximityPercent(1.4)).toBe(0);
    expect(proximityPercent(-0.2)).toBe(100);
  });

  it('prettyJson indenta JSON e preserva texto comum', () => {
    expect(prettyJson('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(prettyJson('Feito.')).toBe('Feito.');
  });
});
