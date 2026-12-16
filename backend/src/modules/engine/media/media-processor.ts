import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { ENV } from '../../../config/config.module';
import type { Env } from '../../../config/env';
import { fieldCipher } from '../../../shared/crypto/field-cipher';
import { createGuardedFetch } from '../../../shared/http/guarded-fetch';
import { REDIS } from '../../../shared/redis/redis.module';
import { OpenRouterChatClient, OpenRouterChatError } from '../../models';
import type { EngineAttachment } from '../engine.types';
import { extensionOf, extractDocumentText, UnreadableDocumentError } from './document-text';

const DOWNLOAD_TIMEOUT_MS = 30_000;
/** Mesmo prazo da resposta guardada: a retentativa não paga a leitura de novo. */
const CACHE_TTL_SECONDS = 24 * 60 * 60;
const AUDIO_FORMATS: Record<string, string> = {
  mp3: 'mp3',
  wav: 'wav',
  flac: 'flac',
  m4a: 'm4a',
  aac: 'aac',
  webm: 'webm',
  ogg: 'ogg',
  oga: 'ogg',
  opus: 'ogg',
};

export interface ProcessedMedia {
  /** Um bloco de texto por anexo, na ordem de chegada. */
  blocks: string[];
  costUsd: number;
  audioSeconds: number;
}

interface Read {
  block: string;
  costUsd: number;
  audioSeconds: number;
}

/** Falha de download que nova tentativa pode resolver. */
export class MediaDownloadError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'MediaDownloadError';
  }
}

/**
 * Áudio e documento viram texto antes da chamada ao modelo (spec agent-media-understanding). Anexo
 * ilegível vira aviso ao modelo; falha transitória sobe e segue a regra de retry da fila. Nem o
 * conteúdo nem o link (que leva token) vão para o log.
 */
@Injectable()
export class MediaProcessor {
  private readonly logger = new Logger(MediaProcessor.name);
  /** Troca nos testes. O link vem do portal do cliente: só endereço público. */
  fetchFn: (url: string, init?: RequestInit) => Promise<Response> = createGuardedFetch({
    userAgent: 'GPTThink-Media/1.0',
  });

  constructor(
    private readonly client: OpenRouterChatClient,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async process(attachments: EngineAttachment[], messageId: string): Promise<ProcessedMedia> {
    const limit = this.env.ENGINE_MEDIA_MAX_ATTACHMENTS;
    const result: ProcessedMedia = { blocks: [], costUsd: 0, audioSeconds: 0 };
    for (const [index, attachment] of attachments.slice(0, limit).entries()) {
      const read = await this.cached(`engine:media:${messageId}:${index}`, () =>
        this.read(attachment),
      );
      result.blocks.push(read.block);
      result.costUsd += read.costUsd;
      result.audioSeconds += read.audioSeconds;
    }
    if (attachments.length > limit) {
      result.blocks.push(`[${attachments.length - limit} arquivo(s) não lido(s): limite por vez]`);
    }
    return result;
  }

  private async read(attachment: EngineAttachment): Promise<Read> {
    const name = attachment.fileName ?? 'arquivo';
    const extension = extensionOf(name);
    try {
      if (attachment.kind === 'audio') return await this.readAudio(attachment, extension);
      if (attachment.kind === 'document')
        return await this.readDocument(attachment, name, extension);
      return unread(name, attachment.kind);
    } catch (error) {
      const rejected = error instanceof OpenRouterChatError && error.kind === 'VALIDATION';
      if (!(error instanceof UnreadableDocumentError) && !rejected) throw error;
      this.logger.warn(
        { kind: attachment.kind, extension, reason: (error as Error).name },
        'anexo não lido',
      );
      return unread(name, attachment.kind);
    }
  }

  private async readAudio(attachment: EngineAttachment, extension: string): Promise<Read> {
    const audio = await this.download(attachment.url, this.env.ENGINE_MEDIA_MAX_AUDIO_MB);
    const transcription = await this.client.transcribe({
      model: this.env.ENGINE_TRANSCRIPTION_MODEL,
      audio,
      format: AUDIO_FORMATS[extension] ?? 'mp3',
    });
    return {
      block: transcription.text
        ? `[Áudio transcrito] ${transcription.text}`
        : '[Áudio sem fala reconhecida]',
      costUsd: transcription.costUsd,
      audioSeconds: transcription.seconds,
    };
  }

  private async readDocument(
    attachment: EngineAttachment,
    name: string,
    extension: string,
  ): Promise<Read> {
    if (!['pdf', 'txt', 'csv', 'docx', 'xlsx'].includes(extension)) {
      return unread(name, attachment.kind);
    }
    const data = await this.download(attachment.url, this.env.ENGINE_MEDIA_MAX_DOCUMENT_MB);
    let costUsd = 0;
    let text: string;
    if (extension === 'pdf') {
      const input = { model: this.env.ENGINE_DOCUMENT_MODEL, pdf: data, fileName: name };
      const free = await this.client.parsePdf({ ...input, engine: 'cloudflare-ai' });
      text = free.text;
      costUsd = free.costUsd;
      // Sem texto: PDF escaneado, só o OCR (pago) lê.
      if (!text) {
        const ocr = await this.client.parsePdf({ ...input, engine: 'mistral-ocr' });
        text = ocr.text;
        costUsd += ocr.costUsd;
      }
    } else {
      text = extractDocumentText(data, extension);
    }
    if (!text) return { ...unread(name, attachment.kind), costUsd };
    const max = this.env.ENGINE_MEDIA_MAX_TEXT_CHARS;
    const cut =
      text.length > max ? `${text.slice(0, max)}\n[documento cortado: longo demais]` : text;
    return { block: `[Documento ${name}]\n${cut}`, costUsd, audioSeconds: 0 };
  }

  /** Baixa com teto de bytes, sem confiar no `Content-Length`. */
  private async download(url: string, maxMb: number): Promise<Buffer> {
    const max = maxMb * 1024 * 1024;
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      const response = await this.fetchFn(url, {
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
      if (!response.ok || !response.body) {
        await response.body?.cancel().catch(() => undefined);
        if (response.status >= 500 || response.status === 429) {
          throw new MediaDownloadError(`anexo no portal: HTTP ${response.status}`);
        }
        throw new UnreadableDocumentError('anexo recusado pelo portal');
      }
      for await (const chunk of response.body) {
        size += chunk.byteLength;
        if (size > max) throw new UnreadableDocumentError('arquivo acima do limite');
        chunks.push(chunk);
      }
    } catch (error) {
      if (error instanceof UnreadableDocumentError || error instanceof MediaDownloadError) {
        throw error;
      }
      // Sem `cause`: o erro de rede pode carregar a URL, que leva o token do portal.
      throw new MediaDownloadError(`falha ao baixar o anexo (${(error as Error).name})`);
    }
    return Buffer.concat(chunks);
  }

  /** O texto lido fica cifrado no Redis; Redis fora do ar só faz ler de novo. */
  private async cached(key: string, read: () => Promise<Read>): Promise<Read> {
    try {
      const raw = await this.redis.get(key);
      if (raw) return JSON.parse(fieldCipher().decrypt(raw)) as Read;
    } catch (error) {
      this.logger.warn({ err: (error as Error).name }, 'leitura guardada do anexo indisponível');
    }
    const result = await read();
    try {
      await this.redis.set(
        key,
        fieldCipher().encrypt(JSON.stringify(result)),
        'EX',
        CACHE_TTL_SECONDS,
      );
    } catch (error) {
      this.logger.warn({ err: (error as Error).name }, 'leitura do anexo não guardada');
    }
    return result;
  }
}

function unread(name: string, kind: EngineAttachment['kind']): Read {
  return { block: `[Arquivo não lido: ${name}, tipo ${kind}]`, costUsd: 0, audioSeconds: 0 };
}
