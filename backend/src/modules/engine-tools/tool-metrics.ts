import { Counter, Histogram } from 'prom-client';
import { metricsRegistry } from '../../shared/metrics/metrics';

/** Origem da ferramenta; `unknown` é nome que o modelo inventou ou de intenção que já não existe. */
export type ToolKind = 'bitrix' | 'api' | 'crm' | 'mcp' | 'internal' | 'unknown';

/** Conjunto fechado, para a métrica não ganhar cardinalidade (design D10). */
export type ToolOutcome =
  | 'ok'
  | 'invalid'
  | 'not_found'
  | 'not_identified'
  | 'simulated'
  | 'unavailable'
  | 'rate_limited'
  | 'timeout'
  | 'failed';

const calls = new Counter({
  name: 'engine_tool_calls_total',
  help: 'Chamadas de ferramenta do motor interno por origem e resultado',
  labelNames: ['kind', 'outcome'],
  registers: [metricsRegistry],
});
const duration = new Histogram({
  name: 'engine_tool_duration_seconds',
  help: 'Duração das ferramentas do motor interno por origem',
  labelNames: ['kind'],
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20],
  registers: [metricsRegistry],
});

/** Sem rótulo de tenant, agente, URL ou nome de intenção: só origem e resultado. */
export function recordToolCall(kind: ToolKind, outcome: ToolOutcome, seconds: number): void {
  calls.inc({ kind, outcome });
  duration.observe({ kind }, seconds);
}
