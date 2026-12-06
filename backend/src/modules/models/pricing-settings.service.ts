import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  pricingSettingsSchema,
  type PricingSettingsInput,
  type PricingSettingsView,
} from '@gptmaker/contracts';
import { eq } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { aiPricingSetting } from '../../shared/database/schema/index';
import { DomainError } from '../../shared/http/api-exception.filter';
import type { PricingSettingsValues } from './credit-suggestion';

type Row = typeof aiPricingSetting.$inferSelect;

const toValues = (row: Row): PricingSettingsValues => ({
  creditValueBrl: Number(row.creditValueBrl),
  usdBrl: Number(row.usdBrl),
  marginPct: Number(row.marginPct),
  avgInputTokens: row.avgInputTokens,
  avgOutputTokens: row.avgOutputTokens,
});

const toView = (row: Row): PricingSettingsView => ({
  ...toValues(row),
  updatedBy: row.updatedBy,
  updatedAt: row.updatedAt.toISOString(),
});

/**
 * Parâmetros da sugestão de créditos (spec openrouter-models, design D6). Linha única, criada na
 * primeira leitura com os valores de partida do schema. Alterar NÃO mexe no custo de modelos já
 * cadastrados: só muda as sugestões seguintes. A auditoria fica a cargo do backoffice.
 */
@Injectable()
export class PricingSettingsService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async get(): Promise<PricingSettingsView> {
    return toView(await this.row());
  }

  /** Valores numéricos para o cálculo da sugestão. */
  async values(): Promise<PricingSettingsValues> {
    return toValues(await this.row());
  }

  /** `actor` identifica o autor (ex.: `operator:<id>`). Valor inválido não altera nada. */
  async update(raw: PricingSettingsInput, actor: string): Promise<PricingSettingsView> {
    const parsed = pricingSettingsSchema.safeParse(raw);
    if (!parsed.success) {
      throw new DomainError(
        'PRICING_SETTINGS_INVALID',
        'Parâmetros de preço inválidos: câmbio, valor do crédito e tokens médios precisam ser positivos e a margem não pode ser negativa.',
        HttpStatus.UNPROCESSABLE_ENTITY,
        parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      );
    }
    const input = parsed.data;
    await this.row();
    const [updated] = await this.db
      .update(aiPricingSetting)
      .set({
        creditValueBrl: String(input.creditValueBrl),
        usdBrl: String(input.usdBrl),
        marginPct: String(input.marginPct),
        avgInputTokens: input.avgInputTokens,
        avgOutputTokens: input.avgOutputTokens,
        updatedBy: actor,
      })
      .where(eq(aiPricingSetting.id, true))
      .returning();
    return toView(updated!);
  }

  private async row(): Promise<Row> {
    // Concorrência: duas primeiras leituras juntas não duplicam, a PK `id = true` barra.
    await this.db.insert(aiPricingSetting).values({}).onConflictDoNothing();
    const [row] = await this.db
      .select()
      .from(aiPricingSetting)
      .where(eq(aiPricingSetting.id, true));
    return row!;
  }
}
