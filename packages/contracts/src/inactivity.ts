import { z } from 'zod';

/** Limites dos degraus de inatividade (spec agent-inactivity). */
export const INACTIVITY_MAX_STEPS = 3;
export const INACTIVITY_MIN_MINUTES = 1;
export const INACTIVITY_MAX_MINUTES = 1440;
export const INACTIVITY_MESSAGE_MAX = 1000;
/** Depois deste tempo da última resposta do agente nenhum degrau dispara mais. */
export const INACTIVITY_WINDOW_HOURS = 24;

export const INACTIVITY_ACTIONS = ['SEND_MESSAGE', 'TRANSFER'] as const;
export type InactivityAction = (typeof INACTIVITY_ACTIONS)[number];

const afterMinutes = z.number().int().min(INACTIVITY_MIN_MINUTES).max(INACTIVITY_MAX_MINUTES);

const sendMessageStep = z
  .object({
    afterMinutes,
    action: z.literal('SEND_MESSAGE'),
    message: z.string().trim().min(1).max(INACTIVITY_MESSAGE_MAX),
  })
  .strict();

const transferStep = z.object({ afterMinutes, action: z.literal('TRANSFER') }).strict();

export const inactivityStepSchema = z.discriminatedUnion('action', [sendMessageStep, transferStep]);
export type InactivityStep = z.infer<typeof inactivityStepSchema>;

/**
 * Degraus de inatividade do agente de motor interno: de 1 a 3, prazos estritamente crescentes,
 * a transferência (no máximo uma) sempre por último. `null` no agente remove a configuração.
 */
export const inactivityRulesSchema = z
  .array(inactivityStepSchema)
  .min(1)
  .max(INACTIVITY_MAX_STEPS)
  .superRefine((steps, ctx) => {
    steps.forEach((step, index) => {
      const previous = steps[index - 1];
      if (previous && step.afterMinutes <= previous.afterMinutes) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'afterMinutes'],
          message: 'os prazos devem ser crescentes',
        });
      }
      if (step.action === 'TRANSFER' && index !== steps.length - 1) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'action'],
          message: 'a transferência deve ser o último degrau',
        });
      }
    });
  });
export type InactivityRules = z.infer<typeof inactivityRulesSchema>;
