import { describe, expect, it } from 'vitest';
import { EngineError } from '../engine';
import { GptMakerError } from '../gptmaker';
import { OpenRouterChatError, type OpenRouterChatErrorKind } from '../models';
import { isPermanentConversationError } from './conversation.service';

describe('isPermanentConversationError', () => {
  it.each<[OpenRouterChatErrorKind, boolean]>([
    ['VALIDATION', true],
    ['UNAUTHORIZED', true],
    ['INVALID_RESPONSE', true],
    ['RATE_LIMITED', false],
    ['UPSTREAM', false],
    ['TIMEOUT', false],
  ])('OpenRouterChatError %s ⇒ permanente: %s', (kind, permanent) => {
    expect(isPermanentConversationError(new OpenRouterChatError(kind, 'x'))).toBe(permanent);
  });

  it('EngineError é permanente; GPTMaker segue a regra de antes; erro desconhecido é transitório', () => {
    expect(isPermanentConversationError(new EngineError('NOT_READY', 'x'))).toBe(true);
    expect(isPermanentConversationError(new GptMakerError('VALIDATION', 'op', 'x'))).toBe(true);
    expect(isPermanentConversationError(new GptMakerError('UNAVAILABLE', 'op', 'x'))).toBe(false);
    expect(isPermanentConversationError(new Error('x'))).toBe(false);
  });
});
