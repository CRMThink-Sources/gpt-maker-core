import { Counter } from 'prom-client';
import { metricsRegistry } from '../../shared/metrics/metrics';

/** Sem rótulo de tenant, agente nem texto: só conta a gravação que se perdeu. */
const writeFailures = new Counter({
  name: 'unanswered_question_write_failures_total',
  help: 'Lacunas registradas pelo modelo que não puderam ser gravadas',
  registers: [metricsRegistry],
});

export const recordGapWriteFailure = (): void => writeFailures.inc();
