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
 * tenantId:dialogId`, um contexto por diálogo do portal. Resolve o primeiro anexo para um link que
 * o motor baixa (os demais ficam de fora: uma mídia por chamada). A resposta fica guardada até ser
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

    const attachment = await this.resolveAttachment(message, target);
    const reply = await this.engines.reply({
      engine: target.engine,
      tenantId: message.tenantId,
      agentId: message.agentId,
      gptmakerAgentId: target.gptmakerAgentId,
      contextId: dialogKey(message),
      ...(message.user.name ? { chatName: message.user.name } : {}),
      text: message.text,
      attachment,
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

  private async resolveAttachment(
    message: InboundMessage,
    target: ForwardTarget,
  ): Promise<EngineAttachment | null> {
    const fileIds = attachmentFileIds(message.params);
    if (!fileIds.length && hasUnknownAttachment(message.params)) {
      this.logger.warn(
        { params: message.params },
        'anexo em formato desconhecido; só o texto segue',
      );
    }
    if (!fileIds.length) return null;
    if (fileIds.length > 1) {
      this.logger.warn({ fileIds }, 'mais de um anexo; só o primeiro segue ao motor');
    }
    const media = await this.media.resolve({
      installationId: target.installationId,
      botId: message.botId,
      fileId: fileIds[0]!,
    });
    return media ? { kind: media.kind, url: media.url, fileName: media.fileName } : null;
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
