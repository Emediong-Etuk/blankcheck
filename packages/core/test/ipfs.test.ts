// The multi-block path, with a DAG built and hashed exactly like IPFS (no real result over
// one block has been seen on Nosana yet; see evidence/phase0.md, item 2).
import { describe, expect, it } from 'vitest';
import { base58Decode, cidFromDigest, sha256 } from '../src/bytes.js';
import { fetchResult, oneBlockFile } from '../src/ipfs.js';

const uv = (n: number): number[] => { const o: number[] = []; while (n > 127) { o.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); } o.push(n); return o; };
const bytes = (...p: (number[] | Uint8Array)[]) => Uint8Array.from(p.flatMap((x) => [...x]));

async function dag(text: string, chunk: number) {
  const data = new TextEncoder().encode(text);
  const blocks = new Map<string, Uint8Array>();
  const links: Uint8Array[] = [];
  for (let i = 0; i < data.length; i += chunk) {
    const leaf = oneBlockFile(data.subarray(i, i + chunk));
    const cid = cidFromDigest(await sha256(leaf));
    blocks.set(cid, leaf);
    links.push(base58Decode(cid));
  }
  // Root: PBLinks (field 2: {Hash}) then Data (field 1: UnixFS{Type: File, filesize}).
  const linkBytes = links.flatMap((h) => { const l = bytes([0x0a, ...uv(h.length)], h); return [0x12, ...uv(l.length), ...l]; });
  const unixfs = [0x08, 0x02, 0x18, ...uv(data.length)];
  const root = bytes(linkBytes, [0x0a, ...uv(unixfs.length), ...unixfs]);
  const rootCid = cidFromDigest(await sha256(root));
  blocks.set(rootCid, root);
  return { rootCid, blocks };
}

const serve = (blocks: Map<string, Uint8Array>, corrupt?: string) => async (url: string) => {
  const cid = /\/ipfs\/(Qm\w+)/.exec(url)?.[1] ?? '';
  if (!url.includes('format=raw')) throw new TypeError('no file route');
  const b = blocks.get(cid);
  if (!b) return new Response('', { status: 404 });
  const out = cid === corrupt ? Uint8Array.from(b, (x, i) => (i === b.length - 1 ? x ^ 1 : x)) : b;
  return new Response(out as unknown as BodyInit, { status: 200, headers: { 'content-type': 'application/vnd.ipld.raw' } });
};

describe('multi-block results', () => {
  const json = JSON.stringify({ status: 'success', opStates: [{ exitCode: 0, logs: Array.from({ length: 1500 }, (_, i) => i).join(',') }] });
  it('reassembles a file split over many blocks, hashing each one', async () => {
    const { rootCid, blocks } = await dag(json, 1000);
    expect(blocks.size).toBeGreaterThan(5);
    const r = await fetchResult(rootCid, { gateways: ['https://g.test'], fileGateways: [], net: { fetch: serve(blocks), retries: 0 } });
    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      expect(r.blocks).toBe(blocks.size);
      expect((r.json as { status: string }).status).toBe('success');
    }
  });
  it('one changed byte in one child block is a MISMATCH', async () => {
    const { rootCid, blocks } = await dag(json, 1000);
    const child = [...blocks.keys()].find((k) => k !== rootCid)!;
    const r = await fetchResult(rootCid, { gateways: ['https://g.test'], fileGateways: [], net: { fetch: serve(blocks, child), retries: 0 } });
    expect(r.status).toBe('mismatch');
  });
  it('refuses a DAG with too many blocks', async () => {
    const { rootCid, blocks } = await dag(json, 100);
    const r = await fetchResult(rootCid, { gateways: ['https://g.test'], fileGateways: [], net: { fetch: serve(blocks), retries: 0 }, limits: { maxBlocks: 10, maxTotalBytes: 1e9, maxDepth: 12 } });
    expect(r).toMatchObject({ status: 'unreadable' });
  });
  it('a missing child block is unreadable, not a pass', async () => {
    const { rootCid, blocks } = await dag(json, 1000);
    blocks.delete([...blocks.keys()][0]!);
    const r = await fetchResult(rootCid, { gateways: ['https://g.test'], fileGateways: [], net: { fetch: serve(blocks), retries: 0 } });
    expect(r.status).toBe('unreadable');
  });
});
