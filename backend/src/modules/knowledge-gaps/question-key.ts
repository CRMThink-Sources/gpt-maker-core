import { createHmac, hkdfSync } from 'node:crypto';

/**
 * Forma comparável da pergunta: minúsculas, sem acentos nem pontuação e com espaços colapsados.
 * Serve à deduplicação por diálogo (spec agent-unanswered-questions, "Sem lacuna duplicada") e à
 * busca por texto na aba.
 */
export function normalizeQuestion(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Chave de deduplicação: HMAC da pergunta normalizada com uma chave por tenant derivada (HKDF) da
 * chave de dados do app. Não é reversível nem adivinhável por hash simples (design D2): o índice
 * único do banco nunca guarda texto de cliente final.
 */
export class QuestionKeys {
  constructor(private readonly secret: Buffer) {}

  static fromBase64Key(base64Key: string): QuestionKeys {
    return new QuestionKeys(Buffer.from(base64Key, 'base64'));
  }

  /** Nulo quando a pergunta não tem letra nem número depois de normalizada. */
  of(tenantId: string, question: string): string | null {
    const normalized = normalizeQuestion(question);
    if (!normalized) return null;
    const key = Buffer.from(hkdfSync('sha256', this.secret, 'unanswered-question', tenantId, 32));
    return createHmac('sha256', key).update(normalized).digest('base64url');
  }
}
