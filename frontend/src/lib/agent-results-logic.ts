/** Participação de `part` em `total`, em % inteiro; 0 quando não há total. */
export function percent(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 100);
}

/** Nível de intensidade (0–4) de uma célula do mapa de calor; 4 só no máximo. */
export function heatLevel(count: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0 || max <= 0) return 0;
  if (count >= max) return 4;
  return (1 + Math.floor((count / max) * 3)) as 1 | 2 | 3;
}
