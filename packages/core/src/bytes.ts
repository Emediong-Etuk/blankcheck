// Small, dependency-free byte tools that run in Node and the browser.

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const INDEX = new Map([...ALPHABET].map((c, i) => [c, i]));

export function base58Decode(s: string): Uint8Array {
  if (s.length === 0 || s.length > 200) throw new Error('bad base58 length');
  let n = 0n;
  for (const c of s) {
    const d = INDEX.get(c);
    if (d === undefined) throw new Error('not base58');
    n = n * 58n + BigInt(d);
  }
  const out: number[] = [];
  while (n > 0n) { out.push(Number(n & 0xffn)); n >>= 8n; }
  for (const c of s) { if (c === '1') out.push(0); else break; }
  return Uint8Array.from(out.reverse());
}

export function base58Encode(b: Uint8Array): string {
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  let s = '';
  while (n > 0n) { s = ALPHABET[Number(n % 58n)] + s; n /= 58n; }
  for (const x of b) { if (x === 0) s = `1${s}`; else break; }
  return s;
}

export const toHex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
}

export async function sha256(b: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', b as unknown as ArrayBuffer));
}

/** A Solana address: base58 of exactly 32 bytes. */
export function isAddress(s: string): boolean {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return false;
  try { return base58Decode(s).length === 32; } catch { return false; }
}

/** CIDv0 is base58(0x12 0x20 || sha256 digest). */
export function cidFromDigest(digest: Uint8Array): string {
  if (digest.length !== 32) throw new Error('digest must be 32 bytes');
  return base58Encode(Uint8Array.from([0x12, 0x20, ...digest]));
}

export function digestFromCid(cid: string): Uint8Array {
  if (!/^Qm[1-9A-HJ-NP-Za-km-z]{44}$/.test(cid)) throw new Error('not a CIDv0');
  const b = base58Decode(cid);
  if (b.length !== 34 || b[0] !== 0x12 || b[1] !== 0x20) throw new Error('not a sha256 CIDv0');
  return b.slice(2);
}
