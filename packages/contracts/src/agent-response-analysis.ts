import { z } from 'zod';
import { localeSchema } from './locale';

/**
 * Análise por IA de uma resposta do agente de motor interno (spec agent-response-analysis):
 * contratos entre o portal e o backend. Somente sugestões: nada aqui altera o agente.
 */

export const RESPONSE_ANALYSIS_EXPECTATION_MAX = 500;

export const RESPONSE_ANALYSIS_VERDICTS = ['OK', 'PROBLEM', 'INCONCLUSIVE'] as const;
export const responseAnalysisVerdictSchema = z.enum(RESPONSE_ANALYSIS_VERDICTS);
export type ResponseAnalysisVerdict = z.infer<typeof responseAnalysisVerdictSchema>;

export const RESPONSE_ANALYSIS_CATEGORIES = [
  'KNOWLEDGE_MISSING',
  'KNOWLEDGE_NOT_RETRIEVED',
  'INSTRUCTION_UNCLEAR',
  'INSTRUCTION_CONFLICT',
  'TOOL_NOT_CALLED',
  'TOOL_MISUSED',
  'MODEL_IGNORED_INSTRUCTION',
  'OTHER',
] as const;
export const responseAnalysisCategorySchema = z.enum(RESPONSE_ANALYSIS_CATEGORIES);
export type ResponseAnalysisCategory = z.infer<typeof responseAnalysisCategorySchema>;

export const RESPONSE_ANALYSIS_MAX_FINDINGS = 6;

/** O que a IA devolve; o backend valida e, fora do formato, pede de novo uma vez. */
export const responseAnalysisOutputSchema = z.object({
  verdict: responseAnalysisVerdictSchema,
  summary: z.string().trim().min(1).max(600),
  findings: z
    .array(
      z.object({
        category: responseAnalysisCategorySchema,
        evidence: z.string().trim().min(1).max(400),
        suggestion: z.string().trim().min(1).max(500),
      }),
    )
    .max(RESPONSE_ANALYSIS_MAX_FINDINGS),
});
export type ResponseAnalysisOutput = z.infer<typeof responseAnalysisOutputSchema>;

/** Pedido do portal: o que o cliente esperava (opcional) e o idioma do texto da análise. */
export const responseAnalysisRequestSchema = z.object({
  expectation: z.string().trim().max(RESPONSE_ANALYSIS_EXPECTATION_MAX).optional(),
  locale: localeSchema.default('pt-BR'),
});
export type ResponseAnalysisRequest = z.input<typeof responseAnalysisRequestSchema>;

/** Uma análise gravada, como o portal a vê (sem tokens nem custo em dólar). */
export interface ResponseAnalysisView {
  id: string;
  verdict: ResponseAnalysisVerdict;
  summary: string;
  findings: ResponseAnalysisOutput['findings'];
  /** O que o cliente disse esperar; nulo quando não escreveu nada. */
  expectation: string | null;
  /** Resposta sem o prompt gravado: a análise usou só o resto do rastro. */
  partial: boolean;
  /** Alguma parte da entrada foi cortada no teto antes de ir à IA. */
  truncated: boolean;
  creditsCharged: number;
  createdAt: string;
}

/** Estado da análise de uma resposta: o que existe e quanto custa uma nova. */
export interface ResponseAnalysisState {
  /** Falso quando o ambiente não tem motor interno ou chave do OpenRouter: o botão some. */
  available: boolean;
  /** Créditos de uma análise nova (0 = sem cobrança). */
  credits: number;
  /** Análises já feitas desta resposta, da mais nova para a mais antiga. */
  items: ResponseAnalysisView[];
}

export interface ResponseAnalysisResult {
  analysis: ResponseAnalysisView;
  /** Verdadeiro quando já existia a mesma análise: devolvida sem IA e sem cobrança. */
  reused: boolean;
}

export const responseAnalysisErrorCodeSchema = z.enum([
  'ANALYSIS_UNAVAILABLE',
  'ANALYSIS_RATE_LIMITED',
  'ANALYSIS_BAD_OUTPUT',
  'ANALYSIS_FAILED',
  'ANALYSIS_NO_TRACE',
  'ANALYSIS_IN_PROGRESS',
  'NO_CREDIT',
]);
export type ResponseAnalysisErrorCode = z.infer<typeof responseAnalysisErrorCodeSchema>;
