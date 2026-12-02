import { TRAINING_TEXT_MAX } from '@gptmaker/contracts';
import { CopyText } from './copy-text';
import { AREA_IDS, FAQ_IDS, SECTION_IDS, STEP_IDS, STEPS_WITH_NOTE } from './content';
import { RoutingMap, type RoutingMapLabels } from './routing-map';

/** Tradutor do namespace `teamGuide`: `useT('teamGuide')` no app, `translatorFor` na LP. */
export type GuideT = (key: string, values?: Record<string, string | number>) => string;

/** Onde o guia aparece: muda só as cores e a fonte dos títulos, nunca o conteúdo. */
export type GuideVariant = 'app' | 'lp';

interface Theme {
  hero: string;
  heroLead: string;
  heading: string;
  accent: string;
  muted: string;
  line: string;
  soft: string;
  pill: string;
  stepNumber: string;
}

// Classes completas (sem montar texto) para o Tailwind enxergá-las no build.
const THEMES: Record<GuideVariant, Theme> = {
  app: {
    hero: 'bg-brand-700 text-white',
    heroLead: 'text-brand-50',
    heading: 'text-zinc-900',
    accent: 'text-brand-700',
    muted: 'text-zinc-600',
    line: 'border-zinc-200',
    soft: 'bg-brand-50',
    pill: 'text-brand-700 hover:bg-brand-50',
    stepNumber: 'bg-brand-600 text-white',
  },
  lp: {
    hero: 'bg-lp-primary text-white',
    heroLead: 'text-white/85',
    heading: 'font-lp-heading text-lp-ink',
    accent: 'text-lp-primary',
    muted: 'text-lp-muted',
    line: 'border-lp-line',
    soft: 'bg-lp-wash',
    pill: 'text-lp-primary hover:bg-lp-wash',
    stepNumber: 'bg-lp-primary text-white',
  },
};

const SECTION = 'scroll-mt-20 py-8';

/** Rótulos do mapa já traduzidos: o mapa é de cliente e não recebe a função `t`. */
function mapLabels(t: GuideT): RoutingMapLabels {
  return {
    description: t('map.aria'),
    steps: ['d1', 'd2', 'd3', 'd4'].map((key) => t(`map.${key}`)),
    zoneOpen: t('map.zoneOpen'),
    zoneOpenShort: t('map.zoneOpenShort'),
    zoneAreas: t('map.zoneAreas'),
    zoneAreasShort: t('map.zoneAreasShort'),
    customer: [t('map.channel'), t('map.customer')],
    connector: [t('map.connector'), t('map.gptthink')],
    reception: [t('map.agent'), t('map.reception')],
    person: [t('map.person'), t('map.consultant')],
    areas: AREA_IDS.map((id) => [t('map.agent'), t(`map.${id}`)] as const),
  };
}

function Role({
  t,
  theme,
  kind,
  highlight,
}: {
  t: GuideT;
  theme: Theme;
  kind: 'main' | 'area';
  highlight: boolean;
}) {
  const rows = ['where', 'does', 'knows', 'howMany'] as const;
  return (
    <div
      className={`rounded-xl border p-5 ${
        highlight ? 'border-amber-300 bg-amber-50' : `${theme.line} bg-white`
      }`}
    >
      <p className={`text-sm ${theme.muted}`}>{t(`roles.${kind}.who`)}</p>
      <h3 className={`mt-1 text-lg font-semibold ${theme.heading}`}>{t(`roles.${kind}.title`)}</h3>
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        {rows.map((row) => (
          <div key={row} className="contents">
            <dt className="font-semibold text-zinc-900">{t(`roles.${kind}.${row}Label`)}</dt>
            <dd className="text-zinc-700">{t(`roles.${kind}.${row}`)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * Guia "Time de Atendentes de IA" (spec agent-team-guide). Componente sem hooks: o mesmo conteúdo
 * serve ao `/app` (tradutor de `useT`) e à LP pública (tradutor de servidor). Só o mapa e o botão de
 * copiar rodam no cliente.
 */
export function TeamGuide({ t, variant }: { t: GuideT; variant: GuideVariant }) {
  const theme = THEMES[variant];

  return (
    <div className="text-zinc-800">
      <header className={`rounded-2xl p-6 sm:p-8 ${theme.hero}`}>
        <p className="text-xs font-semibold tracking-[0.12em] uppercase">{t('hero.eyebrow')}</p>
        <h1
          className={`mt-3 text-3xl leading-tight font-bold tracking-tight sm:text-4xl ${
            variant === 'lp' ? 'font-lp-heading' : ''
          }`}
        >
          {t('hero.title')}
        </h1>
        <p className={`mt-3 max-w-2xl text-base ${theme.heroLead}`}>{t('hero.lead')}</p>
        <div className="mt-6">
          <RoutingMap labels={mapLabels(t)} />
          <div className={`mt-2 flex flex-wrap gap-x-6 gap-y-2 text-sm ${theme.heroLead}`}>
            <span className="inline-flex items-center gap-2">
              <i aria-hidden="true" className="inline-block w-7 border-t-2 border-white" />
              {t('legend.ai')}
            </span>
            <span className="inline-flex items-center gap-2">
              <i
                aria-hidden="true"
                className="inline-block w-7 border-t-2 border-dashed border-white"
              />
              {t('legend.human')}
            </span>
          </div>
        </div>
      </header>

      <nav
        aria-label={t('index.label')}
        className={`mt-4 flex gap-1 overflow-x-auto border-b pb-2 ${theme.line}`}
      >
        {SECTION_IDS.map((id) => (
          <a
            key={id}
            href={`#${id}`}
            className={`flex-none rounded-full px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 ${theme.pill}`}
          >
            {t(`index.${id}`)}
          </a>
        ))}
      </nav>

      <section id="why" className={SECTION}>
        <h2 className={`mb-3 text-2xl font-semibold tracking-tight ${theme.heading}`}>
          {t('why.title')}
        </h2>
        <p className={`max-w-3xl text-base ${theme.muted}`}>{t('why.intro')}</p>
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-red-200 bg-red-50 p-5">
            <span className="mb-2 inline-block rounded-full bg-red-600 px-2.5 py-0.5 text-xs font-semibold text-white">
              {t('why.before.tag')}
            </span>
            <h3 className="text-lg font-semibold text-zinc-900">{t('why.before.title')}</h3>
            <p className="mt-1 text-sm text-zinc-700">{t('why.before.text')}</p>
            <div className="my-3 grid grid-cols-3 gap-2 rounded-lg border-2 border-dashed border-red-200 p-2">
              {AREA_IDS.map((id) => (
                <span
                  key={id}
                  className="rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-center text-sm"
                >
                  {t(`map.${id}`)}
                </span>
              ))}
            </div>
            <p className="text-sm font-semibold text-red-700">{t('why.before.risk')}</p>
          </div>
          <div className={`rounded-xl border p-5 ${theme.line} ${theme.soft}`}>
            <span
              className={`mb-2 inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${theme.stepNumber}`}
            >
              {t('why.after.tag')}
            </span>
            <h3 className="text-lg font-semibold text-zinc-900">{t('why.after.title')}</h3>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-zinc-700">
              {['l1', 'l2', 'l3', 'l4'].map((key) => (
                <li key={key}>{t(`why.after.${key}`)}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section id="roles" className={`${SECTION} border-t ${theme.line}`}>
        <h2 className={`mb-3 text-2xl font-semibold tracking-tight ${theme.heading}`}>
          {t('roles.title')}
        </h2>
        <p className={`max-w-3xl text-base ${theme.muted}`}>{t('roles.intro')}</p>
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <Role t={t} theme={theme} kind="main" highlight />
          <Role t={t} theme={theme} kind="area" highlight={false} />
        </div>
        <p className={`mt-4 text-sm ${theme.muted}`}>{t('roles.note')}</p>
      </section>

      <section id="steps" className={`${SECTION} border-t ${theme.line}`}>
        <h2 className={`mb-3 text-2xl font-semibold tracking-tight ${theme.heading}`}>
          {t('steps.title')}
        </h2>
        <p className={`max-w-3xl text-base ${theme.muted}`}>{t('steps.intro')}</p>
        <ol className="mt-5 grid gap-3">
          {STEP_IDS.map((id, index) => (
            <li
              key={id}
              className={`grid grid-cols-[2.5rem_minmax(0,1fr)] gap-4 rounded-xl border bg-white p-4 ${theme.line}`}
            >
              <span
                aria-hidden="true"
                className={`flex size-10 items-center justify-center rounded-full text-base font-semibold ${theme.stepNumber}`}
              >
                {index + 1}
              </span>
              <div>
                <h3 className="text-base font-semibold text-zinc-900">{t(`steps.${id}.title`)}</h3>
                <span
                  className={`my-1.5 inline-block rounded-md px-2 py-0.5 text-sm ${theme.soft} ${theme.accent}`}
                >
                  {t(`steps.${id}.where`)}
                </span>
                <p className="text-sm text-zinc-700">{t(`steps.${id}.p1`)}</p>
                {STEPS_WITH_NOTE.includes(id) && (
                  <p className="mt-2 text-sm text-zinc-700">{t(`steps.${id}.p2`)}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section id="models" className={`${SECTION} border-t ${theme.line}`}>
        <h2 className={`mb-3 text-2xl font-semibold tracking-tight ${theme.heading}`}>
          {t('models.title')}
        </h2>
        <p className={`max-w-3xl text-base ${theme.muted}`}>{t('models.intro')}</p>
        <div className="mt-5 grid gap-4 md:grid-cols-3">
          {AREA_IDS.map((id) => {
            const text = t(`models.${id}.text`);
            return (
              <CopyText
                key={id}
                title={t(`models.${id}.title`)}
                text={text}
                labels={{
                  count: t('models.count', { count: text.length, limit: TRAINING_TEXT_MAX }),
                  copy: t('models.copy'),
                  copied: t('models.copied'),
                  copyFailed: t('models.copyFailed'),
                }}
              />
            );
          })}
        </div>
      </section>

      <section id="chat" className={`${SECTION} border-t ${theme.line}`}>
        <h2 className={`mb-3 text-2xl font-semibold tracking-tight ${theme.heading}`}>
          {t('chat.title')}
        </h2>
        <p className={`max-w-3xl text-base ${theme.muted}`}>{t('chat.intro')}</p>
        <div className="mt-5 flex max-w-2xl flex-col gap-2.5">
          <Bubble who={t('chat.customer')} text={t('chat.m1')} side="customer" theme={theme} />
          <Bubble who={t('chat.reception')} text={t('chat.m2')} side="reception" theme={theme} />
          <Handover text={t('chat.hand1')} theme={theme} />
          <Bubble who={t('chat.sales')} text={t('chat.m3')} side="area" theme={theme} />
          <Bubble who={t('chat.customer')} text={t('chat.m4')} side="customer" theme={theme} />
          <Bubble who={t('chat.sales')} text={t('chat.m5')} side="area" theme={theme} />
          <Handover text={t('chat.hand2')} theme={theme} />
        </div>
        <p className={`mt-3 text-sm ${theme.muted}`}>{t('chat.note')}</p>
      </section>

      <section id="faq" className={`${SECTION} border-t ${theme.line}`}>
        <h2 className={`mb-3 text-2xl font-semibold tracking-tight ${theme.heading}`}>
          {t('faq.title')}
        </h2>
        <div className="mt-3 max-w-3xl">
          {FAQ_IDS.map((id) => (
            <details key={id} className={`border-t py-3 last:border-b ${theme.line}`}>
              <summary className="cursor-pointer rounded text-base font-semibold text-zinc-900 focus-visible:outline-2 focus-visible:outline-offset-2">
                {t(`faq.${id}.q`)}
              </summary>
              <p className="mt-2 text-sm text-zinc-700">{t(`faq.${id}.a`)}</p>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}

function Bubble({
  who,
  text,
  side,
  theme,
}: {
  who: string;
  text: string;
  side: 'customer' | 'reception' | 'area';
  theme: Theme;
}) {
  const style = {
    customer: `self-end rounded-br-sm ${theme.stepNumber}`,
    reception: 'self-start rounded-bl-sm bg-amber-50 text-zinc-800',
    area: `self-start rounded-bl-sm ${theme.soft} text-zinc-800`,
  }[side];
  return (
    <div className={`max-w-[88%] rounded-2xl px-4 py-2.5 text-sm ${style}`}>
      <small className="mb-0.5 block text-xs font-semibold opacity-80">{who}</small>
      {text}
    </div>
  );
}

function Handover({ text, theme }: { text: string; theme: Theme }) {
  return (
    <p className={`flex items-center justify-center gap-3 text-center text-sm ${theme.muted}`}>
      <span aria-hidden="true" className="w-7 border-t border-dashed border-zinc-400" />
      {text}
      <span aria-hidden="true" className="w-7 border-t border-dashed border-zinc-400" />
    </p>
  );
}
