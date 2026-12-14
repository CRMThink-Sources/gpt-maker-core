/**
 * Endereço público estável da imagem de um treinamento de texto (spec agent-training-image). Fica em
 * `shared` porque o `training` o entrega ao GPTMaker e o `knowledge` o entrega ao motor interno, e o
 * `training` já depende do `knowledge`.
 */
export function trainingImageUrl(apiPublicUrl: string, publicToken: string): string {
  const base = apiPublicUrl.replace(/\/+$/, '');
  return `${base}/public/training-images/${encodeURIComponent(publicToken)}`;
}
