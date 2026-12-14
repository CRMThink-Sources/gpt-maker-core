import { describe, expect, it } from 'vitest';
import { markSnippets, takeImages } from './snippet-images';

describe('imagens dos trechos da base de conhecimento', () => {
  it('marca só o trecho que tem imagem, pelo número dele', () => {
    const marked = markSnippets(
      ['Preços', 'Tabela'],
      [{}, { imageUrl: 'https://api/public/training-images/b' }],
    );

    expect(marked.snippets).toEqual(['Preços', 'Tabela [[imagem:2]]']);
    expect([...marked.images]).toEqual([[2, 'https://api/public/training-images/b']]);
  });

  it('remove marcador escrito dentro do texto do treinamento', () => {
    const marked = markSnippets(['Veja [[imagem:9]] aqui'], [{}]);

    expect(marked.snippets).toEqual(['Veja aqui']);
    expect(marked.images.size).toBe(0);
  });

  const images = new Map([
    [1, 'https://x/1'],
    [2, 'https://x/2'],
  ]);

  it.each([
    ['sem marcador', 'Segue o preço.', 'Segue o preço.', []],
    ['recuo sem marcador intacto', 'Itens:\n  - a    b', 'Itens:\n  - a    b', []],
    ['no fim', 'Segue a tabela.\n[[imagem:2]]', 'Segue a tabela.', ['https://x/2']],
    ['repetido', '[[imagem:1]] Veja [[Imagem: 1]].', 'Veja.', ['https://x/1']],
    ['duas imagens', 'A [[imagem:2]] e B [[imagem:1]]', 'A e B', ['https://x/2', 'https://x/1']],
    ['número desconhecido', 'Nada [[imagem:7]]', 'Nada', []],
    ['só o marcador', '[[imagem:1]]', '', ['https://x/1']],
  ])('troca o marcador pela imagem: %s', (_caso, reply, text, expected) => {
    expect(takeImages(reply, images)).toEqual({ text, images: expected });
  });
});
