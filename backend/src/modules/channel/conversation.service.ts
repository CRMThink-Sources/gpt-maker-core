import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS } from '../../shared/redis/redis.module';
import {
  ConversationEngines,
  EngineError,
  type EngineAttachment,
  type EngineReply,
} from '../engine';
import { GptMakerError } from '../gptmaker';
import { OpenRouterChatError } from '../models';
import { ChatMedia } from './chat-media';
import type { ForwardTarget } from './inbound-gate';
import { dialogKey, type InboundMessage } from './inbound-message';
import { messageIdOf } from './inbound-retry';
import { attachmentFileIds, hasUnknownAttachment } from './message-attachments';

/** Resposta guardada até ser publicada no Bitrix (9.6), para a retentativa não perguntar de novo. */
const REPLY_TTL_SECONDS = 24 * 60 * 60;
/** Teto de links pedidos ao Bitrix24 por mensagem; o motor ainda aplica o limite dele. */
const MAX_RESOLVED_ATTACHMENTS = 10;

export function replyCacheKey(message: InboundMessage): string {
  return `channel:reply:${messageIdOf(message)}`;
}

/**
 * Erro do GPTMaker que nova tentativa não resolve: corpo recusado, agente inexistente, token
 * inválido ou resposta fora do contrato (o GPTMaker pode já ter respondido; repetir duplicaria).
 * Vai direto para a DLQ.
 */
export function isPermanentConversationError(error: unknown): boolean {
  if (error instanceof EngineError) return true;
  // Motor interno: chave ausente/recusada, pedido inválido ou resposta fora do contrato não
  // melhoram com retry; limite, 5xx e timeout seguem o retry da fila e depois a DLQ.
  if (error instanceof OpenRouterChatError) return error.isPermanent;
  return (
    error instanceof GptMakerError &&
    ['VALIDATION', 'NOT_FOUND', 'UNAUTHORIZED', 'INVALID_RESPONSE'].includes(error.kind)
  );
}

/**
 * Pergunta ao motor do agente (GPTMaker ou interno, escolhido pelo gate) com `contextId =
 * tenantId:dialogId`, um contexto por diálogo do portal. Resolve os anexos para links que o motor
 * baixa (o GPTMaker recebe só o primeiro). A resposta fica guardada até ser
 * publicada (retentativa não pergunta de novo, nem gasta outra chamada ao modelo). Sem texto nem
 * anexo utilizável ⇒ `null`.
 */
@Injectable()
export class ConversationService {
  private readonly logger = new Logger(ConversationService.name);

  constructor(
    private readonly engines: ConversationEngines,
    private readonly media: ChatMedia,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async ask(message: InboundMessage, target: ForwardTarget): Promise<EngineReply | null> {
    const cached = await this.cachedReply(message);
    if (cached) return cached;

    const attachments = await this.resolveAttachments(message, target);
    const reply = await this.engines.reply({
      engine: target.engine,
      tenantId: message.tenantId,
      agentId: message.agentId,
      gptmakerAgentId: target.gptmakerAgentId,
      contextId: dialogKey(message),
      ...(message.user.name ? { chatName: message.user.name } : {}),
      text: message.text,
      attachments,
      messageId: messageIdOf(message),
      source: 'channel',
    });
    if (!reply) return null;
    try {
      await this.redis.set(replyCacheKey(message), JSON.stringify(reply), 'EX', REPLY_TTL_SECONDS);
    } catch (error) {
      this.logger.warn({ err: error }, 'resposta não guardada no Redis');
    }
    return reply;
  }

  private async resolveAttachments(
    message: InboundMessage,
    target: ForwardTarget,
  ): Promise<EngineAttachment[]> {
    const fileIds = attachmentFileIds(message.params);
    if (!fileIds.length && hasUnknownAttachment(message.params)) {
      this.logger.warn(
        { params: message.params },
        'anexo em formato desconhecido; só o texto segue',
      );
    }
    // O GPTMaker aceita uma mídia por chamada; o motor interno lê várias.
    const wanted = fileIds.slice(0, target.engine === 'internal' ? MAX_RESOLVED_ATTACHMENTS : 1);
    if (wanted.length < fileIds.length) {
      this.logger.warn({ fileIds }, 'anexos além do limite do motor ficam de fora');
    }
    const attachments: EngineAttachment[] = [];
    for (const fileId of wanted) {
      const media = await this.media.resolve({
        installationId: target.installationId,
        botId: message.botId,
        fileId,
      });
      if (media) attachments.push({ kind: media.kind, url: media.url, fileName: media.fileName });
    }
    return attachments;
  }

  private async cachedReply(message: InboundMessage): Promise<EngineReply | null> {
    try {
      const raw = await this.redis.get(replyCacheKey(message));
      return raw ? (JSON.parse(raw) as EngineReply) : null;
    } catch (error) {
      this.logger.warn({ err: error }, 'resposta guardada indisponível no Redis');
      return null;
    }
  }
}
