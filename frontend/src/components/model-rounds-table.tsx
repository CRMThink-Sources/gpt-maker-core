import type { TraceRoundView } from '@gptmaker/contracts';
import type { TraceLabels } from '@/components/response-trace-modal';

const seconds = (ms: number) =>
  `${(ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s`;

/**
 * Chamadas feitas ao provedor do modelo, uma por linha (spec engine-call-trace). Só o backoffice
 * a desenha: tokens expõem a margem. Compartilhada pela janela do rastro e pelo detalhe da falha.
 */
export function ModelRoundsTable({
  labels,
  rounds,
}: {
  labels: TraceLabels;
  rounds: TraceRoundView[];
}) {
  const columns = labels.roundColumns;
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead className="text-zinc-500">
          <tr>
            <th className="py-1 pr-3 font-medium">#</th>
            <th className="py-1 pr-3 font-medium">{columns.step}</th>
            <th className="py-1 pr-3 font-medium">{columns.finish}</th>
            <th className="py-1 pr-3 font-medium">{columns.promptTokens}</th>
            <th className="py-1 pr-3 font-medium">{columns.completionTokens}</th>
            <th className="py-1 pr-3 font-medium">{columns.duration}</th>
            <th className="py-1 font-medium">{columns.toolCalls}</th>
          </tr>
        </thead>
        <tbody className="text-zinc-800">
          {rounds.map((round, index) => (
            <tr key={index} className="border-t border-zinc-100">
              <td className="py-1 pr-3">{index + 1}</td>
              <td className="py-1 pr-3">{labels.roundSteps[round.step]}</td>
              <td className="py-1 pr-3">{round.finishReason ?? labels.roundNoFinish}</td>
              <td className="py-1 pr-3">{round.promptTokens.toLocaleString('pt-BR')}</td>
              <td className="py-1 pr-3">{round.completionTokens.toLocaleString('pt-BR')}</td>
              <td className="py-1 pr-3">{seconds(round.durationMs)}</td>
              <td className="py-1">{round.toolCalls}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
