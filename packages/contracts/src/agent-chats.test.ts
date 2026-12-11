import { describe, expect, it } from 'vitest';
import {
  CHATS_DEFAULT_LIMIT,
  CHATS_MAX_LIMIT,
  chatDialogsQuerySchema,
  chatMessagesQuerySchema,
} from './agent-chats';

describe('consulta de conversas do agente (contrato)', () => {
  it('usa o limite padrão quando nada é informado', () => {
    expect(chatDialogsQuerySchema.parse({})).toEqual({ limit: CHATS_DEFAULT_LIMIT });
  });

  it('converte o limite que chega como texto na query string', () => {
    expect(chatMessagesQuerySchema.parse({ limit: '10', cursor: 'abc' })).toEqual({
      limit: 10,
      cursor: 'abc',
    });
  });

  it.each([0, -1, CHATS_MAX_LIMIT + 1, 1.5])('recusa o limite %s', (value) => {
    expect(chatDialogsQuerySchema.safeParse({ limit: value }).success).toBe(false);
  });

  it('recusa cursor vazio ou grande demais', () => {
    expect(chatDialogsQuerySchema.safeParse({ cursor: '' }).success).toBe(false);
    expect(chatDialogsQuerySchema.safeParse({ cursor: 'x'.repeat(301) }).success).toBe(false);
  });
});
