import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { layoutMap, RoutingMap, type RoutingMapLabels } from './routing-map';

const LABELS: RoutingMapLabels = {
  description: 'Mapa do atendimento',
  steps: ['O cliente fala pelo canal.', 'A Recepção passa para a área certa.'],
  zoneOpen: 'No canal aberto: só a Recepção',
  zoneOpenShort: 'No canal aberto',
  zoneAreas: 'Atendentes de área',
  zoneAreasShort: 'Fora do canal',
  customer: ['Canal', 'Cliente'],
  connector: ['Conector', 'GPTThink'],
  reception: ['Atendente', 'Recepção'],
  person: ['Pessoa', 'Consultor'],
  areas: [
    ['Atendente', 'Vendas'],
    ['Atendente', 'Suporte'],
    ['Atendente', 'Financeiro'],
  ],
};

function mockReducedMotion(reduce: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockReturnValue({
      matches: reduce,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('RoutingMap', () => {
  it('desenha todos os nós e conta o fluxo em uma lista para leitores de tela', () => {
    mockReducedMotion(false);
    render(<RoutingMap labels={LABELS} />);

    for (const name of ['Cliente', 'GPTThink', 'Recepção', 'Consultor', 'Vendas', 'Suporte']) {
      expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    }
    expect(screen.getByText('Financeiro')).toBeTruthy();

    const list = screen.getByRole('list', { name: 'Mapa do atendimento' });
    expect(list.querySelectorAll('li')).toHaveLength(2);
    // O desenho é decorativo: o fluxo chega ao leitor de tela pela lista.
    expect(screen.getByTestId('routing-map').getAttribute('aria-hidden')).toBe('true');
  });

  it('anima o token quando o usuário não pediu movimento reduzido', () => {
    mockReducedMotion(false);
    render(<RoutingMap labels={LABELS} />);
    expect(screen.queryByTestId('routing-token')).not.toBeNull();
  });

  it('com movimento reduzido mostra o mesmo diagrama, sem o token animado', () => {
    mockReducedMotion(true);
    render(<RoutingMap labels={LABELS} />);
    expect(screen.queryByTestId('routing-token')).toBeNull();
    expect(screen.getByText('Recepção')).toBeTruthy();
  });
});

describe('layoutMap', () => {
  it.each([360, 520, 768, 1180])('em %i px, todos os nós cabem na largura', (width) => {
    const l = layoutMap(width, 3);
    const edges = [
      ...l.top.map((x) => [x - l.topW / 2, x + l.topW / 2]),
      ...l.areas.map((x) => [x - l.areaW / 2, x + l.areaW / 2]),
    ];
    for (const [left, right] of edges) {
      expect(left).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(width);
    }
  });

  it('nenhum nó se sobrepõe ao vizinho na linha de cima nem na de baixo', () => {
    for (const width of [360, 768]) {
      const l = layoutMap(width, 3);
      for (let i = 1; i < l.top.length; i++) {
        expect(l.top[i]! - l.top[i - 1]!).toBeGreaterThanOrEqual(l.topW);
      }
      for (let i = 1; i < l.areas.length; i++) {
        expect(l.areas[i]! - l.areas[i - 1]!).toBeGreaterThanOrEqual(l.areaW);
      }
    }
  });

  it('usa os rótulos curtos em telas estreitas', () => {
    expect(layoutMap(360, 3).narrow).toBe(true);
    expect(layoutMap(1180, 3).narrow).toBe(false);
  });
});
