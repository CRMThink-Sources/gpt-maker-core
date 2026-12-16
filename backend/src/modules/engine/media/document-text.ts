import { strFromU8, unzipSync } from 'fflate';

/** Teto do que se descompacta de um DOCX/XLSX: um arquivo pequeno pode inflar sem limite. */
const MAX_UNZIPPED_BYTES = 30 * 1024 * 1024;

export class UnreadableDocumentError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'UnreadableDocumentError';
  }
}

export function extensionOf(fileName: string): string {
  return /\.([a-z0-9]{1,10})$/i.exec(fileName)?.[1]?.toLowerCase() ?? '';
}

/** Texto de TXT, CSV, DOCX e XLSX (spec agent-media-understanding). PDF é lido fora daqui. */
export function extractDocumentText(data: Buffer, extension: string): string {
  if (extension === 'txt' || extension === 'csv') return decodeText(data);
  if (extension === 'docx') return docxText(unzip(data, (name) => name === 'word/document.xml'));
  if (extension === 'xlsx') {
    return xlsxText(
      unzip(data, (name) => /^xl\/(sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(name)),
    );
  }
  throw new UnreadableDocumentError('formato não suportado');
}

/** UTF-8, com queda para Latin-1 (CSV exportado pelo Excel em português). */
function decodeText(data: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data).trim();
  } catch {
    return data.toString('latin1').trim();
  }
}

function unzip(data: Buffer, wanted: (name: string) => boolean): Record<string, string> {
  let total = 0;
  try {
    const files = unzipSync(data, {
      filter: (file) => {
        if (!wanted(file.name)) return false;
        total += file.originalSize;
        if (total > MAX_UNZIPPED_BYTES) throw new UnreadableDocumentError('arquivo grande demais');
        return true;
      },
    });
    return Object.fromEntries(
      Object.entries(files).map(([name, content]) => [name, strFromU8(content)]),
    );
  } catch (error) {
    if (error instanceof UnreadableDocumentError) throw error;
    throw new UnreadableDocumentError('arquivo corrompido ou protegido por senha');
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeXml(value: string): string {
  return value.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (match, entity: string) => {
    if (entity[0] !== '#') return ENTITIES[entity.toLowerCase()] ?? match;
    const code =
      entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

/** Os trechos `<t>` de um pedaço de XML, juntos. */
const textRuns = (xml: string): string =>
  decodeXml(
    [...xml.matchAll(/<(?:w:)?t(?:\s[^>]*)?>([^<]*)<\/(?:w:)?t>/g)].map((m) => m[1]).join(''),
  );

function docxText(files: Record<string, string>): string {
  const xml = files['word/document.xml'];
  if (xml === undefined) throw new UnreadableDocumentError('documento sem conteúdo');
  return xml
    .split('</w:p>')
    .map((paragraph) => textRuns(paragraph.replace(/<w:tab\/>/g, '<w:t>\t</w:t>')))
    .filter((line) => line.trim() !== '')
    .join('\n');
}

/** Uma linha por linha da planilha, células separadas por tabulação. Datas saem como número. */
function xlsxText(files: Record<string, string>): string {
  const shared = [...(files['xl/sharedStrings.xml'] ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(
    (m) => textRuns(m[1]!),
  );
  const sheets = Object.keys(files)
    .filter((name) => name.startsWith('xl/worksheets/'))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return sheets
    .map((name, index) => {
      const rows = [...files[name]!.matchAll(/<row\b[^>]*?(?<!\/)>([\s\S]*?)<\/row>/g)].map((row) =>
        [...row[1]!.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)]
          .map(([, attributes = '', body = '']) => {
            const value = /<v>([^<]*)<\/v>/.exec(body)?.[1] ?? '';
            if (/\bt="s"/.test(attributes)) return shared[Number(value)] ?? '';
            if (/\bt="inlineStr"/.test(attributes)) return textRuns(body);
            return decodeXml(value);
          })
          .join('\t'),
      );
      const content = rows.filter((row) => row.trim() !== '').join('\n');
      return content && `Planilha ${index + 1}\n${content}`;
    })
    .filter(Boolean)
    .join('\n\n');
}
