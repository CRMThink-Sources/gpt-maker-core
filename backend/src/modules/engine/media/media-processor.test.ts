import { randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { configureFieldCipher } from '../../../shared/crypto/field-cipher';
import { OpenRouterChatError } from '../../models';
import type { EngineAttachment } from '../engine.types';
import { MediaDownloadError, MediaProcessor } from './media-processor';

beforeAll(() => configureFieldCipher(randomBytes(32).toString('base64')));

const audio = (fileName = 'voz.mp3'): EngineAttachment => ({
  kind: 'audio',
  url: 'https://portal/x?token=segredo',
  fileName,
});
const document = (fileName: string): EngineAttachment => ({
  kind: 'document',
  url: 'https://portal/y',
  fileName,
});

function build(opts: { body?: string; status?: number; env?: Record<string, number> } = {}) {
  const store = new Map<string, string>();
  const redis = {
    get: async (key: string) => store.get(key) ?? null,
    set: async (key: string, value: string) => void store.set(key, value),
  };
  const client = {
    transcribe: vi.fn(async () => ({ text: 'quero um orçamento', seconds: 3, costUsd: 0.001 })),
    parsePdf: vi.fn(async (_input: { engine: string }) => ({ text: 'conteúdo', costUsd: 0.002 })),
  };
  const processor = new MediaProcessor(
    client as never,
    redis as never,
    {
      ENGINE_MEDIA_MAX_ATTACHMENTS: 5,
      ENGINE_MEDIA_MAX_AUDIO_MB: 1,
      ENGINE_MEDIA_MAX_DOCUMENT_MB: 1,
      ENGINE_MEDIA_MAX_TEXT_CHARS: 20,
      ...opts.env,
    } as never,
  );
  const fetchFn = vi.fn(
    async () => new Response(opts.body ?? 'bytes', { status: opts.status ?? 200 }),
  );
  processor.fetchFn = fetchFn;
  return { processor, client, fetchFn, store };
}

describe('leitura de anexos', () => {
  it('transcreve cada áudio, na ordem, e soma o custo', async () => {
    const { processor } = build();
    const result = await processor.process([audio(), audio()], 'm1');
    expect(result.blocks).toEqual([
      '[Áudio transcrito] quero um orçamento',
      '[Áudio transcrito] quero um orçamento',
    ]);
    expect(result).toMatchObject({ costUsd: 0.002, audioSeconds: 6 });
  });

  it('não paga de novo na retentativa e guarda o texto cifrado', async () => {
    const { processor, client, store } = build();
    await processor.process([audio()], 'm1');
    await processor.process([audio()], 'm1');
    expect(client.transcribe).toHaveBeenCalledTimes(1);
    expect([...store.values()][0]).not.toContain('orçamento');
  });

  it('usa o OCR quando o leitor grátis não acha texto no PDF', async () => {
    const { processor, client } = build();
    client.parsePdf.mockResolvedValueOnce({ text: '', costUsd: 0 });
    const result = await processor.process([document('nota.pdf')], 'm1');
    expect(client.parsePdf.mock.calls.map(([call]) => call.engine)).toEqual([
      'cloudflare-ai',
      'mistral-ocr',
    ]);
    expect(result.blocks).toEqual(['[Documento nota.pdf]\nconteúdo']);
  });

  it('corta documento longo e diz que cortou', async () => {
    const { processor } = build({ body: 'a'.repeat(30) });
    const { blocks } = await processor.process([document('a.txt')], 'm1');
    expect(blocks[0]).toBe(
      `[Documento a.txt]\n${'a'.repeat(20)}\n[documento cortado: longo demais]`,
    );
  });

  it.each([
    ['vídeo', { kind: 'video' as const, url: 'u', fileName: 'v.mp4' }, {}],
    ['formato não suportado', document('antigo.doc'), {}],
    ['arquivo acima do limite', audio(), { body: 'a'.repeat(2 * 1024 * 1024) }],
    ['recusa do portal', audio(), { status: 404 }],
  ])('avisa o modelo em vez de ignorar: %s', async (_case, attachment, options) => {
    const { processor } = build(options);
    const { blocks } = await processor.process([attachment], 'm1');
    expect(blocks).toEqual([`[Arquivo não lido: ${attachment.fileName}, tipo ${attachment.kind}]`]);
  });

  it('avisa sobre os anexos além do limite', async () => {
    const { processor } = build({ env: { ENGINE_MEDIA_MAX_ATTACHMENTS: 1 } });
    const { blocks } = await processor.process([audio(), audio(), audio()], 'm1');
    expect(blocks.at(-1)).toBe('[2 arquivo(s) não lido(s): limite por vez]');
  });

  it('falha transitória sobe para a fila tentar de novo, sem a URL no erro', async () => {
    const { processor, fetchFn } = build({ status: 503 });
    await expect(processor.process([audio()], 'm1')).rejects.toThrow(MediaDownloadError);
    fetchFn.mockRejectedValueOnce(new Error('https://portal/x?token=segredo'));
    await expect(processor.process([audio()], 'm2')).rejects.not.toThrow('segredo');
  });

  it('transcrição indisponível sobe; áudio recusado vira aviso', async () => {
    const { processor, client } = build();
    client.transcribe.mockRejectedValueOnce(new OpenRouterChatError('UPSTREAM', 'fora do ar'));
    await expect(processor.process([audio()], 'm1')).rejects.toThrow('fora do ar');
    client.transcribe.mockRejectedValueOnce(new OpenRouterChatError('VALIDATION', 'formato'));
    await expect(processor.process([audio()], 'm2')).resolves.toMatchObject({
      blocks: ['[Arquivo não lido: voz.mp3, tipo audio]'],
    });
  });
});
