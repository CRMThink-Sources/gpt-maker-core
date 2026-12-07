import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { configureFieldCipher, fieldCipher } from '../../shared/crypto/field-cipher';
import type { agentIntention } from '../../shared/database/schema/index';
import { ApiCallError, ApiIntentionCaller, fillJsonTemplate } from './api-intention-caller';

type Row = typeof agentIntention.$inferSelect;
interface Seen {
  method?: string;
  url?: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

const servers: http.Server[] = [];
let seen: Seen[] = [];

function serve(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void) {
  return new Promise<string>((resolve) => {
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        seen.push({
          method: req.method,
          url: req.url,
          headers: req.headers,
          body: Buffer.concat(chunks).toString(),
        });
        handler(req, res);
      });
    });
    servers.push(server);
    server.listen(0, '127.0.0.1', () =>
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    );
  });
}

const json = (res: http.ServerResponse, body: unknown, status = 200) => {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
};

const field = (jsonName: string, type: Row['fields'][number]['type'] = 'STRING') => ({
  name: jsonName,
  jsonName,
  description: jsonName,
  type,
  required: false,
});

function intention(overrides: Partial<Row> = {}): Row {
  return {
    kind: 'WEBHOOK',
    httpMethod: 'GET',
    url: 'http://127.0.0.1:1/',
    fields: [field('pedido'), field('nome'), field('quantidade', 'NUMBER')],
    headers: [],
    params: [],
    body: null,
    autoGenerateParams: false,
    autoGenerateBody: false,
    ...overrides,
  } as Row;
}

/** Em teste o servidor é local; só o endereço 127.0.0.2 representa "rede interna proibida". */
const allowLoopback = new ApiIntentionCaller({ isBlocked: (address) => address === '127.0.0.2' });

describe('ApiIntentionCaller', () => {
  beforeAll(() => configureFieldCipher(randomBytes(32).toString('base64')));
  afterEach(() => {
    seen = [];
  });
  afterAll(() => Promise.all(servers.map((server) => new Promise((done) => server.close(done)))));

  describe('montagem da chamada', () => {
    it('substitui {{campo}} na URL, nos parâmetros e nos cabeçalhos, com os valores codificados', async () => {
      const base = await serve((_req, res) => json(res, { ok: true }));
      await allowLoopback.call(
        intention({
          url: `${base}/pedidos/{{pedido}}`,
          params: [{ name: 'cliente', value: '{{nome}}' }],
          headers: [
            { name: 'X-Api-Key', valueEncrypted: fieldCipher().encrypt('chave-{{pedido}}') },
            { name: 'X-Sem-Valor', valueEncrypted: null },
          ],
        }),
        { pedido: 'a/b 1', nome: 'Maria & Cia', quantidade: '' },
      );

      expect(seen[0]).toMatchObject({
        method: 'GET',
        url: '/pedidos/a%2Fb%201?cliente=Maria+%26+Cia',
      });
      expect(seen[0]!.headers['x-api-key']).toBe('chave-a/b 1');
      expect(seen[0]!.headers).not.toHaveProperty('x-sem-valor');
      expect(seen[0]!.headers['user-agent']).toBe('GPTThink-Intention/1.0');
    });

    it('valor com quebra de linha não injeta outro cabeçalho', async () => {
      const base = await serve((_req, res) => json(res, {}));
      await allowLoopback.call(
        intention({
          url: base,
          headers: [{ name: 'X-Nome', valueEncrypted: fieldCipher().encrypt('{{nome}}') }],
        }),
        { nome: 'Ana\r\nX-Injetado: 1', pedido: '', quantidade: '' },
      );
      expect(seen[0]!.headers).not.toHaveProperty('x-injetado');
      expect(seen[0]!.headers['x-nome']).toBe('Ana X-Injetado: 1');
    });

    it('POST com corpo manual: texto escapado entre aspas, número e vazio fora delas', async () => {
      const base = await serve((_req, res) => json(res, {}));
      await allowLoopback.call(
        intention({
          httpMethod: 'POST',
          url: base,
          body: '{"cliente": "{{nome}}", "qtd": {{quantidade}}, "obs": {{pedido}}}',
        }),
        { nome: 'Ana "A" \\ Silva', quantidade: '3', pedido: '' },
      );
      expect(seen[0]!.headers['content-type']).toBe('application/json');
      expect(JSON.parse(seen[0]!.body)).toEqual({ cliente: 'Ana "A" \\ Silva', qtd: 3, obs: null });
    });

    it('o cabeçalho Content-Type do cliente prevalece', async () => {
      const base = await serve((_req, res) => json(res, {}));
      await allowLoopback.call(
        intention({
          httpMethod: 'POST',
          url: base,
          body: '{}',
          headers: [
            {
              name: 'Content-Type',
              valueEncrypted: fieldCipher().encrypt('application/vnd.x+json'),
            },
          ],
        }),
        { pedido: '', nome: '', quantidade: '' },
      );
      expect(seen[0]!.headers['content-type']).toBe('application/vnd.x+json');
    });

    it('autoGenerateBody ignora o corpo manual e manda os campos tipados; vazio fica de fora', async () => {
      const base = await serve((_req, res) => json(res, {}));
      await allowLoopback.call(
        intention({
          httpMethod: 'POST',
          url: base,
          body: '{"manual": true}',
          autoGenerateBody: true,
        }),
        { pedido: '', nome: 'Ana', quantidade: '2' },
      );
      expect(JSON.parse(seen[0]!.body)).toEqual({ nome: 'Ana', quantidade: 2 });
    });

    it('autoGenerateParams manda os campos coletados na query', async () => {
      const base = await serve((_req, res) => json(res, {}));
      await allowLoopback.call(intention({ url: base, autoGenerateParams: true }), {
        pedido: '9',
        nome: '',
        quantidade: '2',
      });
      expect(seen[0]!.url).toBe('/?pedido=9&quantidade=2');
    });

    it.each(['ftp://exemplo.com/', 'javascript:alert(1)', 'não é url'])(
      'URL inválida: %s',
      async (url) => {
        await expect(allowLoopback.call(intention({ url }), {})).rejects.toMatchObject({
          kind: 'INVALID_URL',
        });
      },
    );
  });

  describe('resposta', () => {
    it('devolve o corpo da resposta 2xx', async () => {
      const base = await serve((_req, res) => json(res, { status: 'enviado' }));
      expect(await allowLoopback.call(intention({ url: base }), {})).toEqual({
        status: 200,
        body: '{"status":"enviado"}',
        truncated: false,
      });
    });

    it('resposta maior que o máximo é truncada', async () => {
      const base = await serve((_req, res) => res.writeHead(200).end('x'.repeat(5000)));
      const caller = new ApiIntentionCaller({ isBlocked: () => false, maxBytes: 1000 });
      const result = await caller.call(intention({ url: base }), {});
      expect(result.body).toHaveLength(1000);
      expect(result.truncated).toBe(true);
    });

    it.each([404, 500])('resposta %i vira erro com o status e sem corpo', async (status) => {
      const base = await serve((_req, res) => json(res, { segredo: 'não deve aparecer' }, status));
      const error = await allowLoopback.call(intention({ url: base }), {}).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiCallError);
      expect(error).toMatchObject({ kind: 'HTTP_ERROR', status });
      expect((error as Error).message).not.toContain('segredo');
    });

    it('tempo esgotado', async () => {
      const base = await serve(() => undefined);
      const caller = new ApiIntentionCaller({ isBlocked: () => false, timeoutMs: 150 });
      await expect(caller.call(intention({ url: base }), {})).rejects.toMatchObject({
        kind: 'TIMEOUT',
      });
    });

    it('servidor fora do ar', async () => {
      const base = await serve((_req, res) => res.end());
      const dead = servers.pop()!;
      await new Promise((done) => dead.close(done));
      await expect(allowLoopback.call(intention({ url: base }), {})).rejects.toMatchObject({
        kind: 'NETWORK',
      });
    });
  });

  describe('destinos proibidos (SSRF)', () => {
    const blocked = new ApiIntentionCaller();

    it.each([
      'http://127.0.0.1:9/',
      'http://127.1/',
      'http://2130706433/',
      'http://localhost:9/',
      'http://[::1]:9/',
      'http://[::ffff:127.0.0.1]:9/',
      'http://10.0.0.5/',
      'http://192.168.0.10/',
      'http://172.16.0.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://0.0.0.0/',
    ])('recusa %s sem conectar', async (url) => {
      await expect(blocked.call(intention({ url }), {})).rejects.toMatchObject({ kind: 'BLOCKED' });
    });

    it('recusa o redirecionamento para endereço proibido e não faz a segunda chamada', async () => {
      const base = await serve((_req, res) =>
        res.writeHead(302, { location: 'http://127.0.0.2:9/interno' }).end(),
      );
      await expect(allowLoopback.call(intention({ url: base }), {})).rejects.toMatchObject({
        kind: 'BLOCKED',
      });
      expect(seen).toHaveLength(1);
    });

    it('limita os redirecionamentos', async () => {
      const base = await serve((_req, res) => res.writeHead(302, { location: '/outra' }).end());
      await expect(allowLoopback.call(intention({ url: base }), {})).rejects.toMatchObject({
        kind: 'TOO_MANY_REDIRECTS',
      });
      expect(seen).toHaveLength(4);
    });

    it('segue redirecionamento permitido; POST vira GET sem corpo em 302 e mantém em 307 na mesma origem', async () => {
      for (const [status, method, body] of [
        [302, 'GET', ''],
        [307, 'POST', '{"a":1}'],
      ] as const) {
        seen = [];
        const base = await serve((req, res) =>
          req.url === '/destino'
            ? json(res, { fim: true })
            : res.writeHead(status, { location: '/destino' }).end(),
        );
        const result = await allowLoopback.call(
          intention({ httpMethod: 'POST', url: base, body: '{"a":1}' }),
          {},
        );
        expect(result.body).toBe('{"fim":true}');
        expect(seen[1]).toMatchObject({ method, url: '/destino', body });
      }
    });

    it('307 para outra origem não reenvia o corpo (dados do cliente final)', async () => {
      seen = [];
      const target = await serve((_req, res) => json(res, { fim: true }));
      const base = await serve((_req, res) =>
        res.writeHead(307, { location: `${target}/destino` }).end(),
      );
      await allowLoopback.call(intention({ httpMethod: 'POST', url: base, body: '{"a":1}' }), {});
      expect(seen[1]).toMatchObject({ method: 'GET', url: '/destino', body: '' });
    });

    it('redirecionamento para outro destino não leva os cabeçalhos do cliente', async () => {
      const target = await serve((_req, res) => json(res, {}));
      const base = await serve((_req, res) => res.writeHead(302, { location: target }).end());
      await allowLoopback.call(
        intention({
          url: base,
          headers: [{ name: 'X-Api-Key', valueEncrypted: fieldCipher().encrypt('segredo') }],
        }),
        {},
      );
      expect(seen[0]!.headers['x-api-key']).toBe('segredo');
      expect(seen[1]!.headers).not.toHaveProperty('x-api-key');
    });
  });
});

describe('fillJsonTemplate', () => {
  const types = new Map([
    ['n', 'NUMBER' as const],
    ['b', 'BOOLEAN' as const],
  ]);

  it('texto entre aspas é escapado e não quebra a estrutura', () => {
    const out = fillJsonTemplate('{"a": "{{t}}"}', { t: '", "admin": true, "x": "' }, types);
    expect(JSON.parse(out)).toEqual({ a: '", "admin": true, "x": "' });
  });

  it('valor fora das aspas segue o tipo do campo', () => {
    const out = fillJsonTemplate(
      '{"n": {{n}}, "b": {{b}}, "t": {{t}}, "v": {{v}}}',
      {
        n: '7',
        b: 'true',
        t: 'oi',
        v: '',
      },
      types,
    );
    expect(JSON.parse(out)).toEqual({ n: 7, b: true, t: 'oi', v: null });
  });

  it('aspas escapadas no próprio modelo não confundem o escaner', () => {
    const out = fillJsonTemplate('{"a": "x\\"{{t}}\\"y"}', { t: 'm' }, types);
    expect(JSON.parse(out)).toEqual({ a: 'x"m"y' });
  });

  it('tolera espaços dentro das chaves', () => {
    expect(JSON.parse(fillJsonTemplate('{"a": "{{ t }}"}', { t: 'ok' }, types))).toEqual({
      a: 'ok',
    });
  });
});
