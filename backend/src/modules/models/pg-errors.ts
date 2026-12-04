/** Violação de unicidade do Postgres (23505) na restrição indicada, também quando vem em `cause`. */
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  for (
    let current: unknown = error;
    current && typeof current === 'object';
    current = (current as { cause?: unknown }).cause
  ) {
    const pg = current as { code?: string; constraint?: string };
    if (pg.code === '23505' && pg.constraint === constraint) return true;
  }
  return false;
}

/** Violação de chave estrangeira do Postgres (23503) na restrição indicada, também em `cause`. */
export function isForeignKeyViolation(error: unknown, constraint: string): boolean {
  for (
    let current: unknown = error;
    current && typeof current === 'object';
    current = (current as { cause?: unknown }).cause
  ) {
    const pg = current as { code?: string; constraint?: string };
    if (pg.code === '23503' && pg.constraint === constraint) return true;
  }
  return false;
}
