import { z } from 'zod';

/** Ligação do agente a canais abertos do Bitrix (spec agent-channel-activation). */

/** Quem atende o canal hoje (o bot de boas-vindas do canal). */
export type ChannelCurrentBot =
  | { kind: 'none' }
  | { kind: 'this' }
  | { kind: 'otherAgent'; agentId: string; agentName: string }
  | { kind: 'external' };

/** Canal aberto do portal, como oferecido na escolha. */
export interface ChannelOption {
  id: number;
  name: string;
  active: boolean;
  currentBot: ChannelCurrentBot;
}

/** Canal em que o agente atende. */
export interface AgentChannelRef {
  id: number;
  name: string;
}

/**
 * `attending`: é o bot de ao menos um canal; `none`: não é bot de nenhum; `unavailable`: não deu
 * para consultar o Bitrix agora (o card mostra "Tentar de novo").
 */
export type AgentChannelState =
  | { status: 'attending'; channels: AgentChannelRef[] }
  | { status: 'none' }
  | { status: 'unavailable'; reason: 'BITRIX_UNAVAILABLE' | 'NO_PERMISSION' | 'BOT_NOT_READY' };

export type AgentChannelStatusMap = Record<string, AgentChannelState['status']>;

export interface AgentChannelOptions {
  channels: ChannelOption[];
}

/** Ligar: sem `replace`, um canal que já tem outro bot responde 409 `CHANNEL_HAS_OTHER_BOT`. */
export const attachChannelSchema = z.object({
  replace: z.boolean().default(false),
});
export type AttachChannelInput = z.input<typeof attachChannelSchema>;

/** Códigos de erro do canal (corpo `{ error: { code, message, details } }`). */
export const CHANNEL_ERROR_CODES = [
  'CHANNEL_HAS_OTHER_BOT',
  'CHANNEL_NO_PERMISSION',
  'CHANNEL_BOT_NOT_READY',
  'CHANNEL_AGENT_INACTIVE',
  'CHANNEL_NOT_FOUND',
  'CHANNEL_NOT_CONFIRMED',
  'CHANNEL_UNAVAILABLE',
  'CHANNEL_NOT_ATTACHED',
] as const;
export type ChannelErrorCode = (typeof CHANNEL_ERROR_CODES)[number];

/** `details` do 409 `CHANNEL_HAS_OTHER_BOT`: quem atende o canal e será substituído. */
export interface ChannelHasOtherBotDetails {
  channelName: string;
  currentBot: Exclude<ChannelCurrentBot, { kind: 'none' } | { kind: 'this' }>;
}
