import { describe, expect, it } from 'vitest';
import { channelDebounceName, channelRetryName } from './topology';

describe('nomes da topologia do canal', () => {
  it('a fila de espera do lote leva o atraso no nome (trocar a janela cria fila nova)', () => {
    expect(channelDebounceName(3000)).toBe('channel.debounce.3000ms');
    expect(channelDebounceName(3000)).not.toBe(channelDebounceName(5000));
  });

  it('não colide com as esperas de retentativa', () => {
    expect(channelDebounceName(10000)).not.toBe(channelRetryName(10000));
  });
});
