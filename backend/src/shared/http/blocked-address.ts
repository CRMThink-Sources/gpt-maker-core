import { isIP } from 'node:net';

/**
 * Endereços que a URL de um cliente não pode atingir (rede interna, loopback, metadados). Fica em
 * `shared` porque é usado por mais de um módulo (webhook de saída dos gatilhos e chamada de API das
 * intenções do motor interno, design D5 de `motor-intencoes-crm`). Texto que não é IP é bloqueado.
 */
export function isBlockedAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return isBlockedV4(address.split('.').map(Number) as [number, number]);
  if (version === 6) {
    const bytes = ipv6Bytes(address);
    return bytes === null || isBlockedV6(bytes);
  }
  return true;
}

function isBlockedV4([a, b]: [number, number]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

function isBlockedV6(bytes: number[]): boolean {
  const zeroPrefix = (count: number) => bytes.slice(0, count).every((byte) => byte === 0);
  // `::` e `::1` (os 15 primeiros bytes zerados).
  if (zeroPrefix(15) && bytes[15]! <= 1) return true;
  const embedded = (start: number) =>
    isBlockedV4([bytes[start]!, bytes[start + 1]!] as [number, number]);
  // IPv4 mapeado (::ffff:a.b.c.d, que o `URL` reescreve como ::ffff:7f00:1) e compatível (::a.b.c.d).
  if (zeroPrefix(10) && bytes[10] === 0xff && bytes[11] === 0xff) return embedded(12);
  if (zeroPrefix(12)) return embedded(12);
  // NAT64 (64:ff9b::/96) e 6to4 (2002::/16) carregam um IPv4 que também não pode ser interno.
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b) {
    if (bytes.slice(4, 12).every((byte) => byte === 0)) return embedded(12);
  }
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return embedded(2);
  return (
    (bytes[0]! & 0xfe) === 0xfc || // fc00::/7 (único local)
    (bytes[0] === 0xfe && (bytes[1]! & 0x80) === 0x80) || // fe80::/10 e fec0::/10
    bytes[0] === 0xff // multicast
  );
}

/** Os 16 bytes de um IPv6 já validado por `isIP`, ou `null` se não for possível lê-lo. */
function ipv6Bytes(address: string): number[] | null {
  let text = address.split('%')[0]!.toLowerCase();
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number) as [number, number, number, number];
    text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, rest, ...extra] = text.split('::');
  if (extra.length) return null;
  const left = head ? head.split(':') : [];
  const right = rest ? rest.split(':') : [];
  const missing = 8 - left.length - right.length;
  if (rest === undefined ? left.length !== 8 : missing < 0) return null;
  const groups = [...left, ...Array<string>(rest === undefined ? 0 : missing).fill('0'), ...right];
  const bytes = groups.flatMap((group) => {
    const value = Number.parseInt(group, 16);
    return [(value >> 8) & 0xff, value & 0xff];
  });
  return bytes.length === 16 && bytes.every((byte) => Number.isInteger(byte)) ? bytes : null;
}
