import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createGuardedFetch, isBlockedAddressError } from './guarded-fetch';

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;

let server: http.Server;
let base: string;
let handler: Handler;
const seen: { url?: string; headers: http.IncomingHttpHeaders; body: string }[] = [];

beforeEach(async () => {
  seen.length = 0;
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      seen.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() });
      handler(req, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** Loopback liberado só para falar com o servidor do teste: `true` = endereço proibido. */
const allowLoopback = (address: string) => address === '10.0.0.1';

describe('createGuardedFetch', () => {
  it('devolve status, cabeçalhos e corpo', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json', 'x-teste': 'a' });
      res.end('{"ok":true}');
    };
    const fetcher = createGuardedFetch({ isBlocked: allowLoopback });

    const response = await fetcher(`${base}/x`);

    expect(response.status).toBe(200);
    expect(response.headers.get('x-teste')).toBe('a');
    expect(await response.json()).toEqual({ ok: true });
  });

  it('envia o corpo e os cabeçalhos do pedido, sem compressão', async () => {
    handler = (_req, res) => res.end('ok');
    const fetcher = createGuardedFetch({ isBlocked: allowLoopback });

    await fetcher(`${base}/m`, {
      method: 'POST',
      headers: { authorization: 'Bearer abc', 'content-type': 'application/json' },
      body: '{"a":1}',
    });

    expect(seen[0]!.body).toBe('{"a":1}');
    expect(seen[0]!.headers.authorization).toBe('Bearer abc');
    expect(seen[0]!.headers['accept-encoding']).toBe('identity');
  });

  it('entrega o corpo em fluxo, sem esperar o fim da resposta', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: um\n\n');
      // Não termina: o cliente tem de conseguir ler o primeiro pedaço mesmo assim.
    };
    const fetcher = createGuardedFetch({ isBlocked: allowLoopback });
    const controller = new AbortController();

    const response = await fetcher(`${base}/sse`, { signal: controller.signal });
    const reader = response.body!.getReader();
    const first = await reader.read();

    expect(new TextDecoder().decode(first.value)).toBe('data: um\n\n');
    controller.abort();
    await reader.cancel().catch(() => undefined);
  });

  it('cancela pelo AbortSignal', async () => {
    handler = () => undefined;
    const fetcher = createGuardedFetch({ isBlocked: allowLoopback });

    await expect(fetcher(`${base}/lento`, { signal: AbortSignal.timeout(50) })).rejects.toThrow();
  });

  it('respostas sem corpo (204) não quebram', async () => {
    handler = (_req, res) => {
      res.writeHead(204);
      res.end();
    };
    const fetcher = createGuardedFetch({ isBlocked: allowLoopback });

    const response = await fetcher(`${base}/vazio`);

    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
  });

  describe('destinos proibidos', () => {
    it('recusa IP literal interno sem abrir conexão', async () => {
      handler = (_req, res) => res.end('x');
      const fetcher = createGuardedFetch();

      await expect(fetcher(base)).rejects.toSatisfy(isBlockedAddressError);
      expect(seen).toHaveLength(0);
    });

    it('recusa nome que resolve para endereço interno', async () => {
      handler = (_req, res) => res.end('x');
      const fetcher = createGuardedFetch();
      const port = new URL(base).port;

      await expect(fetcher(`http://localhost:${port}/`)).rejects.toSatisfy(isBlockedAddressError);
      expect(seen).toHaveLength(0);
    });

    it('recusa protocolo que não é http(s)', async () => {
      const fetcher = createGuardedFetch({ isBlocked: allowLoopback });

      await expect(fetcher('file:///etc/passwd')).rejects.toSatisfy(isBlockedAddressError);
    });

    it('revalida o destino do redirecionamento', async () => {
      handler = (_req, res) => {
        res.writeHead(302, { location: 'http://10.0.0.1/interno' });
        res.end();
      };
      const fetcher = createGuardedFetch({ isBlocked: allowLoopback });

      await expect(fetcher(`${base}/r`)).rejects.toSatisfy(isBlockedAddressError);
    });
  });

  describe('redirecionamento', () => {
    it('segue na mesma origem mantendo os cabeçalhos', async () => {
      handler = (req, res) => {
        if (req.url === '/a') {
          res.writeHead(302, { location: '/b' });
          res.end();
        } else {
          res.end('fim');
        }
      };
      const fetcher = createGuardedFetch({ isBlocked: allowLoopback });

      const response = await fetcher(`${base}/a`, { headers: { authorization: 'Bearer abc' } });

      expect(await response.text()).toBe('fim');
      expect(seen[1]!.headers.authorization).toBe('Bearer abc');
    });

    it('para outra origem não leva credenciais', async () => {
      const other = http.createServer((req, res) => {
        seen.push({ url: req.url, headers: req.headers, body: '' });
        res.end('outro');
      });
      await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
      const otherUrl = `http://127.0.0.1:${(other.address() as AddressInfo).port}/z`;
      handler = (_req, res) => {
        res.writeHead(302, { location: otherUrl });
        res.end();
      };
      const fetcher = createGuardedFetch({ isBlocked: allowLoopback });

      try {
        const response = await fetcher(`${base}/a`, {
          headers: { authorization: 'Bearer abc', 'x-api-key': 'segredo' },
        });
        expect(await response.text()).toBe('outro');
      } finally {
        other.closeAllConnections();
        await new Promise<void>((resolve) => other.close(() => resolve()));
      }

      const last = seen.at(-1)!;
      expect(last.headers.authorization).toBeUndefined();
      expect(last.headers['x-api-key']).toBeUndefined();
    });

    it('não repete POST em outra origem', async () => {
      handler = (_req, res) => {
        res.writeHead(307, { location: 'http://localhost:1/x' });
        res.end();
      };
      const fetcher = createGuardedFetch({ isBlocked: allowLoopback });

      await expect(fetcher(`${base}/p`, { method: 'POST', body: '{}' })).rejects.toThrow(
        'redirecionamento recusado',
      );
    });

    it('limita a quantidade de redirecionamentos', async () => {
      handler = (_req, res) => {
        res.writeHead(302, { location: '/loop' });
        res.end();
      };
      const fetcher = createGuardedFetch({ isBlocked: allowLoopback, maxRedirects: 2 });

      await expect(fetcher(`${base}/loop`)).rejects.toThrow('redirecionamentos demais');
      expect(seen).toHaveLength(3);
    });

    it('devolve o redirecionamento quando pedido manual', async () => {
      handler = (_req, res) => {
        res.writeHead(302, { location: '/b' });
        res.end();
      };
      const fetcher = createGuardedFetch({ isBlocked: allowLoopback });

      const response = await fetcher(`${base}/a`, { redirect: 'manual' });

      expect(response.status).toBe(302);
      expect(seen).toHaveLength(1);
    });
  });
});

describe('corpo URLSearchParams (troca de token do OAuth)', () => {
  it('é enviado como texto codificado', async () => {
    const server = http.createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => res.end(data));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const fetch = createGuardedFetch({ isBlocked: () => false });

    const res = await fetch(`http://127.0.0.1:${port}/token`, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'authorization_code', code: 'a b' }),
    });

    expect(await res.text()).toBe('grant_type=authorization_code&code=a+b');
    server.close();
  });
});
