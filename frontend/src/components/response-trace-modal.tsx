'use client';

import type {
  AdminResponseTraceView,
  CallPayloadView,
  ResponseAnalysisResult,
  ResponseAnalysisState,
  ResponseTraceView,
  TraceToolView,
} from '@gptmaker/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CallPayloadModal } from '@/components/call-payload-modal';
import { Modal } from '@/components/modal';
import { ResponseAnalysisPanel, type AnalysisLabels } from '@/components/response-analysis-panel';
import { ModelRoundsTable } from '@/components/model-rounds-table';
import { Alert, Badge, Loading, buttonClass, type Tone } from '@/components/ui';
import { MESSAGES } from '@/i18n/config';
import { knowledgeLabelKind, prettyJson, proximityPercent } from '@/lib/agent-chats';

/** Textos da janela: o mesmo bloco `chats.trace` de `messages/*`, no idioma do portal ou em pt-BR no backoffice. */
export type TraceLabels = (typeof MESSAGES)['pt-BR']['chats']['trace'];

/** Backoffice não tem seletor de idioma: usa pt-BR. */
export const ADMIN_TRACE_LABELS: TraceLabels = MESSAGES['pt-BR'].chats.trace;

/**
 * Análise por IA da resposta (spec agent-response-analysis). Só o portal a passa; `load` e `run`
 * precisam ser estáveis entre renderizações, pois o painel recarrega quando `load` muda.
 */
export interface TraceAnalysis {
  labels: AnalysisLabels;
  load: (messageId: string) => Promise<ResponseAnalysisState>;
  run: (messageId: string, expectation: string) => Promise<ResponseAnalysisResult>;
  errorMessage: (error: unknown) => string;
}

export type TraceState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; trace: ResponseTraceView | AdminResponseTraceView };

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));

const OUTCOME_TONE: Record<TraceToolView['outcome'], Tone> = {
  ok: 'green',
  simulated: 'green',
  invalid: 'amber',
  not_found: 'amber',
  not_identified: 'amber',
  unavailable: 'red',
  rate_limited: 'red',
  timeout: 'red',
  failed: 'red',
};

/**
 * Copia o texto do bloco. `navigator.clipboard` some fora de contexto seguro (ex.: iframe do Bitrix)
 * e pode ser negado: nos dois casos só não confirma, nada quebra. O nome acessível leva o do bloco.
 */
function CopyButton({ text, name, labels }: { text: string; name: string; labels: TraceLabels }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return;
    }
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };
  return (
    <>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={`${labels.copy}: ${name}`}
        className={buttonClass('ghost', 'sm')}
      >
        {copied ? labels.copied : labels.copy}
      </button>
      <span role="status" className="sr-only">
        {copied ? labels.copied : ''}
      </span>
    </>
  );
}

/** Bloco de texto preservando quebras, com rolagem própria (retornos podem ser longos) e cópia. */
function Block({ label, text, labels }: { label: string; text: string; labels: TraceLabels }) {
  return (
    <div className="mt-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-zinc-500">{label}</p>
        <CopyButton text={text} name={label} labels={labels} />
      </div>
      <pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-zinc-50 p-3 text-xs break-words whitespace-pre-wrap text-zinc-800">
        {text}
      </pre>
    </div>
  );
}

/** Resumo do topo: contagens e, sem treinamento usado, o motivo da busca vazia (spec internal-engine). */
function Summary({
  labels,
  trace,
  showNothingUsed,
}: {
  labels: TraceLabels;
  trace: ResponseTraceView | AdminResponseTraceView;
  showNothingUsed: boolean;
}) {
  const lookup = trace.lookup;
  const mcpTools = trace.tools.filter((tool) => tool.kind === 'mcp').length;
  const otherTools = trace.tools.length - mcpTools;
  const reason =
    trace.knowledge.length > 0 || !lookup?.empty
      ? null
      : {
          ABOVE_LIMIT: fill(labels.lookupAboveLimit, {
            nearest: lookup.nearest === null ? 0 : proximityPercent(lookup.nearest),
            limit: proximityPercent(lookup.limit),
          }),
          NONE_INDEXED: labels.lookupNoneIndexed,
          FAILED: labels.lookupFailed,
          NO_TEXT: labels.lookupNoText,
        }[lookup.empty];
  return (
    <section aria-label={labels.summaryTitle} className="rounded-xl bg-zinc-50 p-4">
      <dl className="grid grid-cols-3 gap-4">
        <div>
          <dt className="text-xs font-medium text-zinc-500">{labels.knowledgeTitle}</dt>
          <dd className="text-2xl font-semibold text-zinc-900">{trace.knowledge.length}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-zinc-500">{labels.toolsTitle}</dt>
          <dd className="text-2xl font-semibold text-zinc-900">{otherTools}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-zinc-500">{labels.mcpTitle}</dt>
          <dd className="text-2xl font-semibold text-zinc-900">{mcpTools}</dd>
        </div>
      </dl>
      {reason && <p className="mt-3 text-sm text-zinc-700">{reason}</p>}
      {showNothingUsed && trace.knowledge.length === 0 && trace.tools.length === 0 && !reason && (
        <p className="mt-3 text-sm text-zinc-600">{labels.nothingUsed}</p>
      )}
    </section>
  );
}

/**
 * Janela com o que o agente usou numa resposta (spec agent-response-trace): trechos de
 * treinamento e ações executadas, com argumentos e retorno. Compartilhada pelo portal e pelo
 * backoffice; quem abre carrega o rastro e entrega o estado.
 */
export function ResponseTraceModal({
  labels,
  state,
  onClose,
  showPrompt = false,
  loadCall,
  analysis,
}: {
  labels: TraceLabels;
  state: TraceState;
  onClose: () => void;
  /** Só o portal passa: mostra a análise por IA da resposta. */
  analysis?: TraceAnalysis;
  /** Só o backoffice liga: o portal nunca mostra o prompt, mesmo que o campo viesse na resposta. */
  showPrompt?: boolean;
  /** Só o backoffice passa: lê request e response de uma chamada (spec engine-call-payload). */
  loadCall?: (callIndex: number) => Promise<CallPayloadView>;
}) {
  const [openCall, setOpenCall] = useState<number | null>(null);
  // O Esc vale para a janela de cima: com a chamada aberta, esta não fecha junto.
  const requestClose = () => {
    if (openCall === null) onClose();
  };
  return (
    <>
      <Modal title={labels.title} onRequestClose={requestClose} size="wide">
        {state.status === 'loading' && <Loading label={labels.loading} />}
        {state.status === 'error' && <Alert tone="error">{state.message}</Alert>}
        {state.status === 'ready' && (
          <TraceBody
            labels={labels}
            trace={state.trace}
            showPrompt={showPrompt}
            onOpenCall={showPrompt && loadCall ? setOpenCall : undefined}
            analysis={analysis}
          />
        )}
      </Modal>
      {openCall !== null && loadCall && (
        <CallPayloadModal
          labels={labels}
          callIndex={openCall}
          load={loadCall}
          onClose={() => setOpenCall(null)}
        />
      )}
    </>
  );
}

/**
 * Prompt enviado ao modelo (spec agent-admin-view): só aparece no backoffice, cujo rastro traz o
 * campo `prompt`; a resposta do portal não o tem e este bloco nem é desenhado. Recolhido por padrão.
 */
function PromptSection({
  labels,
  prompt,
}: {
  labels: TraceLabels;
  prompt: AdminResponseTraceView['prompt'];
}) {
  return (
    <section aria-label={labels.promptTitle}>
      <details className="rounded-xl border border-zinc-200 p-4">
        <summary className="cursor-pointer text-sm font-semibold text-zinc-900">
          {labels.promptTitle}
        </summary>
        {prompt ? (
          <div className="mt-3">
            <p className="text-xs text-zinc-500">{labels.promptHint}</p>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
              <dt className="text-zinc-500">{labels.promptModel}</dt>
              <dd className="text-zinc-800">{prompt.model}</dd>
              <dt className="text-zinc-500">{labels.promptMaxTokens}</dt>
              <dd className="text-zinc-800">{prompt.maxTokens}</dd>
              <dt className="text-zinc-500">{labels.promptHistory}</dt>
              <dd className="text-zinc-800">{prompt.historyMessages}</dd>
              <dt className="text-zinc-500">{labels.promptTools}</dt>
              <dd className="break-words text-zinc-800">
                {prompt.tools.length ? prompt.tools.join(', ') : labels.promptToolsEmpty}
              </dd>
            </dl>
            <Block label={labels.promptSystem} text={prompt.system} labels={labels} />
            {prompt.truncated && <p className="mt-2 text-xs text-zinc-500">{labels.truncated}</p>}
          </div>
        ) : (
          <p className="mt-3 text-sm text-zinc-600">{labels.promptMissing}</p>
        )}
      </details>
    </section>
  );
}

/**
 * Formatação fixa em pt-BR de propósito: a seção só aparece no backoffice, que não tem seletor de
 * idioma. Custo por resposta é de frações de centavo: mínimo de 5 casas e até 8, para nunca virar zero. */
const usd = (value: number) =>
  `US$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 5, maximumFractionDigits: 8 })}`;

/**
 * Consumo medido da resposta (spec agent-admin-view): só o backoffice o recebe e liga; o portal
 * nunca o desenha, pois tokens e custo expõem a margem. Sem registro, explica em vez de zerar.
 */
function UsageSection({
  labels,
  usage,
}: {
  labels: TraceLabels;
  usage: AdminResponseTraceView['usage'];
}) {
  return (
    <section aria-label={labels.usageTitle} className="rounded-xl border border-zinc-200 p-4">
      <h3 className="text-sm font-semibold text-zinc-900">{labels.usageTitle}</h3>
      {usage ? (
        <>
          <p className="mt-1 text-xs text-zinc-500">{labels.usageHint}</p>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
            <dt className="text-zinc-500">{labels.usageModel}</dt>
            <dd className="break-words text-zinc-800">{usage.model}</dd>
            <dt className="text-zinc-500">{labels.usagePrompt}</dt>
            <dd className="text-zinc-800">{usage.promptTokens.toLocaleString('pt-BR')}</dd>
            <dt className="text-zinc-500">{labels.usageCompletion}</dt>
            <dd className="text-zinc-800">{usage.completionTokens.toLocaleString('pt-BR')}</dd>
            <dt className="text-zinc-500">{labels.usageEmbedding}</dt>
            <dd className="text-zinc-800">{usage.embeddingTokens.toLocaleString('pt-BR')}</dd>
            <dt className="text-zinc-500">{labels.usageEstimated}</dt>
            <dd className="text-zinc-800">{usd(usage.estimatedCostUsd)}</dd>
            {usage.reportedCostUsd !== null && (
              <>
                <dt className="text-zinc-500">{labels.usageReported}</dt>
                <dd className="text-zinc-800">{usd(usage.reportedCostUsd)}</dd>
              </>
            )}
          </dl>
        </>
      ) : (
        <p className="mt-2 text-sm text-zinc-600">{labels.usageMissing}</p>
      )}
    </section>
  );
}

/** Chamadas ao modelo da resposta (spec engine-call-trace): só o backoffice. Nulo = não gravado. */
function RoundsSection({
  labels,
  rounds,
  onOpen,
}: {
  labels: TraceLabels;
  rounds: AdminResponseTraceView['rounds'];
  onOpen?: (callIndex: number) => void;
}) {
  return (
    <section aria-label={labels.roundsTitle} className="rounded-xl border border-zinc-200 p-4">
      <h3 className="text-sm font-semibold text-zinc-900">{labels.roundsTitle}</h3>
      {rounds && rounds.length > 0 ? (
        <>
          <p className="mt-1 text-xs text-zinc-500">{labels.roundsHint}</p>
          <ModelRoundsTable labels={labels} rounds={rounds} onOpen={onOpen} />
        </>
      ) : (
        <p className="mt-2 text-sm text-zinc-600">{labels.roundsMissing}</p>
      )}
    </section>
  );
}

/** Liga o painel de análise à resposta aberta, mantendo `load` estável entre renderizações. */
function AnalysisSlot({ analysis, messageId }: { analysis: TraceAnalysis; messageId: string }) {
  const { load, run } = analysis;
  const loadOne = useCallback(() => load(messageId), [load, messageId]);
  const runOne = useCallback(
    (expectation: string) => run(messageId, expectation),
    [run, messageId],
  );
  return (
    <ResponseAnalysisPanel
      labels={analysis.labels}
      load={loadOne}
      run={runOne}
      errorMessage={analysis.errorMessage}
    />
  );
}

function TraceBody({
  labels,
  trace,
  showPrompt,
  onOpenCall,
  analysis,
}: {
  labels: TraceLabels;
  trace: ResponseTraceView | AdminResponseTraceView;
  showPrompt: boolean;
  onOpenCall?: (callIndex: number) => void;
  analysis?: TraceAnalysis;
}) {
  if (!trace.recorded) return <Alert tone="warning">{labels.notRecorded}</Alert>;
  const prompt = showPrompt && 'prompt' in trace ? trace.prompt : undefined;
  const hasPromptSlot = prompt !== undefined;
  const usage = showPrompt && 'usage' in trace ? trace.usage : undefined;
  const rounds = showPrompt && 'rounds' in trace ? trace.rounds : undefined;
  return (
    <div className="space-y-6">
      <Summary labels={labels} trace={trace} showNothingUsed={!hasPromptSlot} />
      {analysis && (
        <AnalysisSlot key={trace.messageId} analysis={analysis} messageId={trace.messageId} />
      )}
      {usage !== undefined && <UsageSection labels={labels} usage={usage} />}
      {rounds !== undefined && (
        <RoundsSection labels={labels} rounds={rounds} onOpen={onOpenCall} />
      )}
      {hasPromptSlot && <PromptSection labels={labels} prompt={prompt} />}
      <section aria-label={labels.knowledgeTitle}>
        <h3 className="text-sm font-semibold text-zinc-900">{labels.knowledgeTitle}</h3>
        {trace.knowledge.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500">{labels.knowledgeEmpty}</p>
        ) : (
          <ul className="mt-2 space-y-3">
            {trace.knowledge.map((item, index) => {
              const kind = knowledgeLabelKind(item);
              return (
                <li
                  key={`${item.trainingId}-${index}`}
                  className="rounded-xl border border-zinc-200 p-4"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium text-zinc-900">
                      {kind === 'name'
                        ? item.trainingName
                        : kind === 'removed'
                          ? labels.removedTraining
                          : labels.unknownTraining}
                    </p>
                    <Badge tone="brand">
                      {fill(labels.proximity, { value: `${proximityPercent(item.distance)}%` })}
                    </Badge>
                    {item.origin && item.origin !== 'VECTOR' && (
                      <Badge tone="zinc">{labels.foundByWords}</Badge>
                    )}
                  </div>
                  <p className="mt-2 text-sm whitespace-pre-wrap text-zinc-700">{item.content}</p>
                  {item.truncated && (
                    <p className="mt-2 text-xs text-zinc-500">{labels.truncated}</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <ToolSection
        labels={labels}
        title={labels.toolsTitle}
        empty={labels.toolsEmpty}
        tools={trace.tools.filter((tool) => tool.kind !== 'mcp')}
      />
      <ToolSection
        labels={labels}
        title={labels.mcpTitle}
        empty={labels.mcpEmpty}
        tools={trace.tools.filter((tool) => tool.kind === 'mcp')}
      />
    </div>
  );
}

/** Lista de chamadas de ferramenta; as de servidor MCP ganham seção própria para conferência. */
function ToolSection({
  labels,
  title,
  empty,
  tools,
}: {
  labels: TraceLabels;
  title: string;
  empty: string;
  tools: TraceToolView[];
}) {
  return (
    <section aria-label={title}>
      <h3 className="text-sm font-semibold text-zinc-900">{title}</h3>
      {tools.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-500">{empty}</p>
      ) : (
        <ul className="mt-2 space-y-3">
          {tools.map((tool, index) => (
            <li key={index} className="rounded-xl border border-zinc-200 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium text-zinc-900">
                  {tool.name ?? labels.unknownTool}
                </p>
                <Badge tone="zinc">{labels.kinds[tool.kind]}</Badge>
                <Badge tone={OUTCOME_TONE[tool.outcome]}>{labels.outcomes[tool.outcome]}</Badge>
                <span className="text-xs text-zinc-500">
                  {fill(labels.duration, { ms: tool.durationMs })}
                </span>
              </div>
              <Block label={labels.arguments} text={prettyJson(tool.args)} labels={labels} />
              <Block label={labels.returned} text={tool.output} labels={labels} />
              {tool.detail && (
                <Block label={labels.details} text={prettyJson(tool.detail)} labels={labels} />
              )}
              {tool.truncated && <p className="mt-2 text-xs text-zinc-500">{labels.truncated}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
