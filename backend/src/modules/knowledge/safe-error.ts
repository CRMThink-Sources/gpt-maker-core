// Erros do driver Postgres/Drizzle carregam a query com os parâmetros (texto do treinamento e
// vetor). No log vai só a categoria e uma mensagem curta, nunca o objeto do erro (spec agent-knowledge-base).
export function safeError(error: unknown): { name: string; message: string } {
  if (error instanceof Error) {
    return { name: error.name, message: error.message.split('\n')[0]?.slice(0, 200) ?? '' };
  }
  return { name: 'UnknownError', message: '' };
}
