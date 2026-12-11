import { HttpStatus } from '@nestjs/common';
import type { ResponseAnalysisErrorCode } from '@gptmaker/contracts';
import { DomainError } from '../../shared/http/api-exception.filter';

const ERRORS: Record<ResponseAnalysisErrorCode, { message: string; status: HttpStatus }> = {
  ANALYSIS_UNAVAILABLE: {
    message: 'A análise por IA não está disponível neste ambiente.',
    status: HttpStatus.SERVICE_UNAVAILABLE,
  },
  ANALYSIS_RATE_LIMITED: {
    message: 'Muitas análises em pouco tempo. Tente de novo mais tarde.',
    status: HttpStatus.TOO_MANY_REQUESTS,
  },
  ANALYSIS_BAD_OUTPUT: {
    message: 'Não foi possível concluir a análise desta resposta. Nenhum crédito foi cobrado.',
    status: HttpStatus.BAD_GATEWAY,
  },
  ANALYSIS_FAILED: {
    message:
      'A análise por IA falhou agora. Tente de novo em instantes; você não paga por uma análise que falhou.',
    status: HttpStatus.BAD_GATEWAY,
  },
  ANALYSIS_NO_TRACE: {
    message:
      'Esta resposta não tem o que analisar: o rastro dela não foi gravado ou já foi apagado.',
    status: HttpStatus.UNPROCESSABLE_ENTITY,
  },
  ANALYSIS_IN_PROGRESS: {
    message: 'Esta análise já está em andamento. Aguarde o resultado.',
    status: HttpStatus.CONFLICT,
  },
  NO_CREDIT: {
    message: 'Seus créditos acabaram. Adicione créditos para analisar a resposta.',
    status: HttpStatus.UNPROCESSABLE_ENTITY,
  },
};

export function analysisError(code: keyof typeof ERRORS): DomainError {
  const { message, status } = ERRORS[code];
  return new DomainError(code, message, status);
}
