import { describe, expect, it } from 'vitest';
import { EMPTY_AFTER_TOOL_REPLY, emptyReplyStep } from './empty-reply';

describe('emptyReplyStep', () => {
  it.each([
    [false, false, 'retry'],
    [false, true, 'retry_with_nudge'],
    [true, true, 'fallback'],
    [true, false, 'fail'],
  ] as const)('já tentou=%s, ferramenta ok=%s: %s', (retried, toolRanOk, expected) => {
    expect(emptyReplyStep(retried, toolRanOk)).toBe(expected);
  });

  it('a resposta neutra não promete transferência', () => {
    expect(EMPTY_AFTER_TOOL_REPLY).not.toMatch(/transfer|atendente|pessoa/i);
  });
});
