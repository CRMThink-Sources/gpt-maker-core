import { Injectable, Logger } from '@nestjs/common';
import { type GptMakerConversationRequest, GptMakerClient } from '../gptmaker';
import { EngineError } from './engine.errors';
import type { ConversationEngine, EngineInput, EngineReply } from './engine.types';

/**
 * Motor do GPTMaker (`POST /agent/{id}/conversation`): comportamento de sempre. Texto vai como
 * `prompt`; o anexo vai na variante do tipo (imagem, áudio, vídeo, documento) com o texto de
 * legenda, exceto áudio, que não tem variante com texto. Sem texto nem anexo ⇒ `null`.
 */
@Injectable()
export class GptMakerEngine implements ConversationEngine {
  private readonly logger = new Logger(GptMakerEngine.name);

  constructor(private readonly gptmaker: GptMakerClient) {}

  async reply(input: EngineInput): Promise<EngineReply | null> {
    const request = this.buildRequest(input);
    if (!request) return null;
    if (!input.gptmakerAgentId) {
      throw new EngineError(
        'NOT_CONFIGURED',
        'O agente não tem espelho no GPTMaker para responder por este motor',
      );
    }
    return this.gptmaker.sendMessage(input.gptmakerAgentId, request);
  }

  buildRequest(input: EngineInput): GptMakerConversationRequest | null {
    const base = {
      contextId: input.contextId,
      ...(input.chatName ? { chatName: input.chatName } : {}),
    };
    const text = input.text.trim();
    const media = input.attachments[0];
    switch (media?.kind) {
      case 'image':
        return { ...base, image: media.url, ...(text ? { prompt: text } : {}) };
      case 'audio':
        if (text) {
          this.logger.warn('texto junto com áudio não vai ao GPTMaker (variante sem prompt)');
        }
        return { ...base, audio: media.url };
      case 'video':
        return { ...base, video: media.url, ...(text ? { prompt: text } : {}) };
      case 'document':
        return { ...base, document: media.url, ...(text ? { prompt: text } : {}) };
      default:
        return text ? { ...base, prompt: text } : null;
    }
  }
}
