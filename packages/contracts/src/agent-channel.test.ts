import { describe, expect, it } from 'vitest';
import { attachChannelSchema } from './agent-channel';

describe('attachChannelSchema', () => {
  it.each([
    [{}, false],
    [{ replace: true }, true],
    [{ replace: false }, false],
  ])('corpo %j resulta em replace=%s', (body, expected) => {
    expect(attachChannelSchema.parse(body).replace).toBe(expected);
  });

  it('recusa replace que não é booleano', () => {
    expect(attachChannelSchema.safeParse({ replace: 'sim' }).success).toBe(false);
  });
});
