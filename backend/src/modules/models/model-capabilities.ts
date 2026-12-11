/**
 * O modelo se SABE sem suporte a ferramentas (spec agent-engine-tools, design D1). Só
 * `supportsTools === false` conta: `null` (modelo do GPTMaker, cadastrado antes das capacidades ou
 * catálogo sem `supported_parameters`) é desconhecido e nunca bloqueia nem avisa.
 */
export const lacksTools = (model: { supportsTools: boolean | null }): boolean =>
  model.supportsTools === false;
