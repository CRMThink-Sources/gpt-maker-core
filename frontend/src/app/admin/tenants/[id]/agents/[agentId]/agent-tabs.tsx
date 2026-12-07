import type { AdminAgentView } from '@gptmaker/contracts';
import type { ReactNode } from 'react';
import { Badge, Card } from '@/components/ui';
import {
  businessHoursLines,
  FUNCTION_MODE_LABELS,
  PUBLICATION_STATUS_LABELS,
  TRAINING_STATUS_LABELS,
  TRAINING_TYPE_LABELS,
} from '@/lib/admin-agent';
import { dateTime } from '../../../shared';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="mb-4">
      <h2 className="border-b border-zinc-100 px-5 py-3 text-sm font-semibold text-zinc-900">
        {title}
      </h2>
      <div className="px-5 py-4 text-sm">{children}</div>
    </Card>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="mt-0.5 break-words text-zinc-900">{value || '—'}</dd>
    </div>
  );
}

const Empty = ({ children }: { children: string }) => <p className="text-zinc-500">{children}</p>;

export function ConfigTab({ agent }: { agent: AdminAgentView }) {
  const settings = Object.entries(agent.settings);
  return (
    <>
      <Section title="Comportamento">
        {agent.behavior ? (
          <p className="whitespace-pre-wrap text-zinc-900">{agent.behavior}</p>
        ) : (
          <Empty>Sem comportamento definido.</Empty>
        )}
      </Section>
      <Section title="Perfil">
        <dl className="grid gap-4 sm:grid-cols-3">
          <Fact label="Tipo" value={agent.type} />
          <Fact label="Cargo" value={agent.jobName} />
          <Fact label="Site" value={agent.jobSite} />
          <div className="sm:col-span-3">
            <Fact label="Descrição do cargo" value={agent.jobDescription} />
          </div>
        </dl>
      </Section>
      <Section title="Horário de funcionamento">
        {agent.businessHours ? (
          <>
            <p className="mb-2 text-xs text-zinc-500">{agent.businessHours.timezone}</p>
            <ul className="space-y-0.5">
              {businessHoursLines(agent.businessHours).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </>
        ) : (
          <Empty>Atende 24 horas.</Empty>
        )}
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          <Fact label="Mensagem fora do horário" value={agent.outOfHoursMessage} />
          <Fact
            label="Transfere fora do horário"
            value={agent.outOfHoursTransfer ? 'Sim' : 'Não'}
          />
        </dl>
      </Section>
      <Section title="Outras configurações">
        {settings.length === 0 ? (
          <Empty>Nenhuma.</Empty>
        ) : (
          <dl className="grid gap-4 sm:grid-cols-3">
            {settings.map(([key, value]) => (
              <Fact
                key={key}
                label={key}
                value={typeof value === 'string' ? value : JSON.stringify(value)}
              />
            ))}
          </dl>
        )}
      </Section>
    </>
  );
}

export function ContentTab({ agent }: { agent: AdminAgentView }) {
  return (
    <>
      <Section title={`Treinamentos (${agent.trainings.length})`}>
        {agent.engine === 'internal' && (
          <p className="mb-3 text-xs text-zinc-500">
            Motor interno: o estado de cada texto é o da indexação para consulta (Processando =
            ainda sem vetor; Falhou = não foi indexado). Site, vídeo e documento não são
            consultados.
          </p>
        )}
        {agent.trainings.length === 0 ? (
          <Empty>Nenhum treinamento.</Empty>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {agent.trainings.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <p className="font-medium text-zinc-900">
                    {TRAINING_TYPE_LABELS[t.type]}
                    {t.source ? ` · ${t.source}` : ''}
                  </p>
                  <p className="text-xs text-zinc-500">
                    {t.tags.length > 0 ? `Tags: ${t.tags.join(', ')} · ` : ''}
                    {t.expiresAt ? `Expira em ${dateTime(t.expiresAt)}` : 'Não expira'}
                    {t.managed ? ' · gerado pela função' : ''}
                  </p>
                </div>
                <Badge
                  tone={t.status === 'DONE' ? 'green' : t.status === 'FAILED' ? 'red' : 'zinc'}
                >
                  {TRAINING_STATUS_LABELS[t.status]}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={`Intenções (${agent.intentions.length})`}>
        {agent.intentions.length === 0 ? (
          <Empty>Nenhuma intenção.</Empty>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {agent.intentions.map((i) => (
              <li key={i.id} className="py-2">
                <p className="font-medium text-zinc-900">
                  {i.name}{' '}
                  <span className="text-xs font-normal text-zinc-500">
                    {i.kind === 'BITRIX' ? 'Ação no portal' : 'API do cliente'}
                    {i.active ? '' : ' · inativa'}
                    {i.managed ? ' · gerada pela função' : ''}
                  </span>
                </p>
                <p className="text-xs text-zinc-600">{i.whenToUse}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={`Funções (${agent.functions.length})`}>
        {agent.functions.length === 0 ? (
          <Empty>Nenhuma função aplicada.</Empty>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {agent.functions.map((f) => (
              <li key={f.templateCode} className="flex items-center justify-between gap-2 py-2">
                <p className="font-medium text-zinc-900">
                  {f.templateName}{' '}
                  <span className="text-xs font-normal text-zinc-500">
                    {f.version === null ? 'sem versão publicada' : `versão ${f.version}`} ·{' '}
                    {FUNCTION_MODE_LABELS[f.mode]}
                  </span>
                </p>
                <Badge tone={f.publicationStatus === 'FAILED' ? 'red' : 'zinc'}>
                  {PUBLICATION_STATUS_LABELS[f.publicationStatus]}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
