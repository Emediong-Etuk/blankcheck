// Fetch a result from IPFS and prove its bytes match the CID recorded on chain.
//
// Two routes, raced; the first one that verifies wins:
//  - raw blocks (?format=raw) from gateways that serve them; every block is hashed, links followed.
//  - the plain file from a fast gateway (Nosana's own). For a file of one block (up to 256 KiB),
//    the dag-pb block is rebuilt exactly from the file bytes and hashed. Same proof, faster.
// Only a raw block that fails its hash counts as a mismatch: a rebuilt block that doesn't
// match may just be a file split into blocks, so that route simply gives way to the others.
import { base58Encode, digestFromCid, equalBytes, sha256 } from './bytes.js';
import { parseDagPb } from './dagpb.js';
import { fetchBytes, SourceError, type NetOptions } from './net.js';

/** Gateways that honour ?format=raw (evidence/phase0.md, item 2). */
export const DEFAULT_GATEWAYS = ['https://gateway.pinata.cloud', 'https://ipfs.filebase.io', 'https://trustless-gateway.link'];
/** Fast gateways that return the file itself. */
export const DEFAULT_FILE_GATEWAYS = ['https://nosana.mypinata.cloud'];
/** Default chunk size used when the result was added to IPFS. */
const ONE_BLOCK_MAX = 262_144;

export interface IpfsLimits { maxBlocks: number; maxTotalBytes: number; maxDepth: number }
export const DEFAULT_LIMITS: IpfsLimits = { maxBlocks: 512, maxTotalBytes: 16 * 1024 * 1024, maxDepth: 12 };

export type FetchedResult =
  | { status: 'ok'; json: unknown; size: number; blocks: number; gateway: string; route: 'raw' | 'file'; notes: string[] }
  | { status: 'mismatch'; notes: string[] }
  | { status: 'unreadable'; why: string; notes: string[] };

class Mismatch extends Error {}
class Limit extends Error {}

export interface FetchResultOptions {
  gateways?: string[];
  fileGateways?: string[];
  net?: NetOptions;
  limits?: IpfsLimits;
}

export async function fetchResult(cid: string, o: FetchResultOptions = {}): Promise<FetchedResult> {
  const gateways = o.gateways ?? DEFAULT_GATEWAYS;
  const fileGateways = o.fileGateways ?? DEFAULT_FILE_GATEWAYS;
  const limits = o.limits ?? DEFAULT_LIMITS;
  const stop = new AbortController();
  const net: NetOptions = { ...o.net, signal: o.net?.signal ? AbortSignal.any([o.net.signal, stop.signal]) : stop.signal };
  const notes: string[] = [];

  type Win = { data: Uint8Array; blocks: number; gateway: string; route: 'raw' | 'file' };
  const attempts: Promise<Win>[] = [
    ...fileGateways.map(async (gw): Promise<Win> => ({ data: await viaFile(cid, gw, net), blocks: 1, gateway: gw, route: 'file' })),
    ...gateways.map(async (gw): Promise<Win> => {
      const state = { blocks: 0, bytes: 0 };
      const data = await readRaw(cid, gw, net, limits, state, 0);
      return { data, blocks: state.blocks, gateway: gw, route: 'raw' };
    }),
  ];

  let win: Win;
  try {
    win = await Promise.any(attempts);
  } catch (agg) {
    const errs = (agg as AggregateError).errors as Error[];
    const mism = errs.filter((e) => e instanceof Mismatch);
    if (mism.length) {
      for (const e of mism) notes.push(e.message);
      return { status: 'mismatch', notes };
    }
    const lim = errs.find((e) => e instanceof Limit || (e instanceof SourceError && e.kind === 'too-big'));
    if (lim) return { status: 'unreadable', why: lim.message, notes };
    return { status: 'unreadable', why: `No IPFS gateway could give us the result (${errs.map((e) => e.message).join('; ').slice(0, 300)}).`, notes };
  } finally {
    stop.abort();
  }
  // Settle the rest quietly; report raw gateways that sent wrong bytes.
  const rest = await Promise.allSettled(attempts);
  for (const r of rest) if (r.status === 'rejected' && r.reason instanceof Mismatch) notes.push(`${r.reason.message} Another gateway sent the right bytes.`);

  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(win.data); } catch {
    return { status: 'unreadable', why: 'The result is not valid UTF-8 text.', notes };
  }
  try {
    return { status: 'ok', json: JSON.parse(text), size: win.data.length, blocks: win.blocks, gateway: win.gateway, route: win.route, notes };
  } catch {
    return { status: 'unreadable', why: 'The result is not valid JSON.', notes };
  }
}

/** Encode a one-block UnixFS file exactly as IPFS does: PBNode{Data: UnixFS{Type: File, Data, filesize}}. */
export function oneBlockFile(data: Uint8Array): Uint8Array {
  const uv = (n: number): number[] => { const o: number[] = []; while (n > 127) { o.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); } o.push(n); return o; };
  const unixfs = data.length > 0
    ? [0x08, 0x02, 0x12, ...uv(data.length), ...data, 0x18, ...uv(data.length)]
    : [0x08, 0x02, 0x18, 0x00];
  return Uint8Array.from([0x0a, ...uv(unixfs.length), ...unixfs]);
}

async function viaFile(cid: string, gw: string, net: NetOptions): Promise<Uint8Array> {
  const want = digestFromCid(cid);
  const r = await fetchBytes(`${gw}/ipfs/${cid}`, {}, { ...net, maxBytes: ONE_BLOCK_MAX, retries: 1 });
  if (r.status !== 200) throw new SourceError(`${new URL(gw).host} answered HTTP ${r.status}`, 'bad-reply', gw);
  if (!equalBytes(await sha256(oneBlockFile(r.body)), want)) {
    throw new SourceError(`${new URL(gw).host}: the file could not be checked as one block`, 'bad-reply', gw);
  }
  return r.body;
}

async function readRaw(cid: string, gw: string, net: NetOptions, limits: IpfsLimits, state: { blocks: number; bytes: number }, depth: number): Promise<Uint8Array> {
  if (depth > limits.maxDepth) throw new Limit('The result is nested too deeply to check.');
  if (++state.blocks > limits.maxBlocks) throw new Limit('The result has too many blocks to check.');
  const block = await fetchBlock(cid, gw, net);
  state.bytes += block.length;
  if (state.bytes > limits.maxTotalBytes) throw new Limit('The result is too big to check.');
  let node;
  try { node = parseDagPb(block); } catch { throw new Limit('The result is not a file we know how to read.'); }
  const parts: Uint8Array[] = [node.data];
  for (const link of node.links) {
    if (link.length !== 34 || link[0] !== 0x12 || link[1] !== 0x20) throw new Limit('The result links to a block of a kind we cannot check.');
    parts.push(await readRaw(base58Encode(link), gw, net, limits, state, depth + 1));
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

async function fetchBlock(cid: string, gw: string, net: NetOptions): Promise<Uint8Array> {
  const want = digestFromCid(cid);
  const r = await fetchBytes(`${gw}/ipfs/${cid}?format=raw`, { headers: { accept: 'application/vnd.ipld.raw' } }, { ...net, maxBytes: 2 * 1024 * 1024 });
  if (r.status !== 200) throw new SourceError(`${new URL(gw).host} answered HTTP ${r.status}`, r.status === 404 ? 'not-found' : 'bad-reply', gw);
  if (!/application\/vnd\.ipld\.raw/i.test(r.headers.get('content-type') ?? '')) {
    throw new SourceError(`${new URL(gw).host} did not send a raw block`, 'bad-reply', gw);
  }
  if (!equalBytes(await sha256(r.body), want)) throw new Mismatch(`${new URL(gw).host} sent bytes that do not match the CID.`);
  return r.body;
}
