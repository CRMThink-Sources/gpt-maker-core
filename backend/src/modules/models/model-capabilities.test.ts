import { describe, expect, it } from 'vitest';
import { lacksTools } from './model-capabilities';

describe('lacksTools', () => {
  it.each([
    [false, true],
    [true, false],
    [null, false],
  ])('supportsTools %s => %s', (supportsTools, esperado) => {
    expect(lacksTools({ supportsTools })).toBe(esperado);
  });
});
