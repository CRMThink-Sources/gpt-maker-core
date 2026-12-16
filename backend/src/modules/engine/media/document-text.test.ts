import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { extractDocumentText, UnreadableDocumentError } from './document-text';

const zip = (files: Record<string, string>) =>
  Buffer.from(
    zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)]))),
  );

describe('texto de documentos', () => {
  it('lê TXT e CSV em UTF-8 ou Latin-1', () => {
    expect(extractDocumentText(Buffer.from('preço;10'), 'csv')).toBe('preço;10');
    expect(extractDocumentText(Buffer.from('preço', 'latin1'), 'txt')).toBe('preço');
  });

  it('lê os parágrafos de um DOCX', () => {
    const docx = zip({
      'word/document.xml':
        '<w:body><w:p><w:r><w:t>Olá</w:t></w:r><w:r><w:t xml:space="preserve"> mundo</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>A &amp; B</w:t><w:tab/><w:t>fim</w:t></w:r></w:p></w:body>',
    });
    expect(extractDocumentText(docx, 'docx')).toBe('Olá mundo\nA & B\tfim');
  });

  it('lê as linhas de um XLSX, com texto compartilhado, número e texto em linha', () => {
    const xlsx = zip({
      'xl/sharedStrings.xml': '<sst><si><t>Produto</t></si><si><t>Valor</t></si></sst>',
      'xl/worksheets/sheet1.xml':
        '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>Café</t></is></c><c r="B2"><v>12.5</v></c></row></sheetData>',
    });
    expect(extractDocumentText(xlsx, 'xlsx')).toBe('Planilha 1\nProduto\tValor\nCafé\t12.5');
  });

  it.each([
    ['arquivo corrompido', Buffer.from('não é zip'), 'docx'],
    ['formato antigo', Buffer.from('x'), 'doc'],
  ])('recusa %s', (_case, data, extension) => {
    expect(() => extractDocumentText(data, extension)).toThrow(UnreadableDocumentError);
  });

  it('recusa arquivo que infla além do teto', () => {
    const bomb = zip({ 'word/document.xml': ' '.repeat(31 * 1024 * 1024) });
    expect(() => extractDocumentText(bomb, 'docx')).toThrow('grande demais');
  });
});
