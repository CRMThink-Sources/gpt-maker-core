import { type Locale, renderNotificationText } from '@gptmaker/contracts';
import { formatDate, formatDays } from './messages';

export interface RuleMessageValues {
  /** Dias que faltam de fato para o fim do período (só `INVOICE_DUE`). */
  daysLeft?: number;
  /** Fim do período (só `INVOICE_DUE`). */
  periodEnd?: Date;
  portal: string;
}

/**
 * Texto da regra no idioma do portal, com queda para pt-BR quando a regra não tem o idioma (spec
 * automatic-notifications, "Texto com marcadores e idioma do portal"). `{{dias}}` usa os dias que
 * faltam de fato, não os da regra, para o aviso que sai com atraso continuar correto.
 */
export function renderRuleMessage(
  messages: { 'pt-BR': string; en?: string; es?: string },
  locale: Locale,
  values: RuleMessageValues,
): string {
  // Na queda para pt-BR, unidade e data também seguem pt-BR: não misturar idiomas na frase.
  const effective: Locale = messages[locale] ? locale : 'pt-BR';
  const template = messages[effective] ?? messages['pt-BR'];
  return renderNotificationText(template, {
    portal: values.portal,
    dias: values.daysLeft === undefined ? '' : formatDays(effective, values.daysLeft),
    data: values.periodEnd ? formatDate(effective, values.periodEnd) : '',
  });
}

/** Dias inteiros que faltam até `periodEnd`, arredondando para cima (nunca menos que 0). */
export function daysUntil(periodEnd: Date, now: Date): number {
  return Math.max(0, Math.ceil((periodEnd.getTime() - now.getTime()) / 86_400_000));
}
