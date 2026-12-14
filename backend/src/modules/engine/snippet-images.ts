/**
 * Imagem do texto de treinamento no motor interno (spec agent-knowledge-base). O modelo não recebe o
 * endereço da imagem: o trecho leva um marcador com o número dele, o modelo repete o marcador quando
 * usa aquele trecho e o motor o troca pela imagem. Assim só vai a imagem do que foi usado, e não a de
 * todo trecho que a busca trouxe.
 */
// Leva junto o espaço antes do marcador; o resto do texto (recuo, blocos de código) fica como veio.
const MARKER = /[ \t]*\[\[\s*imagem\s*:\s*(\d+)\s*\]\]/gi;

export interface MarkedSnippets {
  snippets: string[];
  /** Número do marcador ⇒ endereço público da imagem. */
  images: Map<number, string>;
}

/** `sources` segue a ordem de `snippets`. Marcador escrito no próprio texto não vale. */
export function markSnippets(
  snippets: readonly string[],
  sources: readonly { imageUrl?: string }[],
): MarkedSnippets {
  const images = new Map<number, string>();
  const marked = snippets.map((snippet, index) => {
    const clean = snippet.replace(MARKER, '');
    const url = sources[index]?.imageUrl;
    if (!url) return clean;
    images.set(index + 1, url);
    return `${clean} [[imagem:${index + 1}]]`;
  });
  return { snippets: marked, images };
}

/** Tira os marcadores da resposta e devolve as imagens citadas, sem repetir, na ordem citada. */
export function takeImages(
  reply: string,
  images: ReadonlyMap<number, string>,
): { text: string; images: string[] } {
  const used = new Set<string>();
  const text = reply.replace(MARKER, (_marker, index: string) => {
    const url = images.get(Number(index));
    if (url) used.add(url);
    return '';
  });
  return {
    text: (text === reply ? text : text.replace(/\n{3,}/g, '\n\n')).trim(),
    images: [...used],
  };
}
