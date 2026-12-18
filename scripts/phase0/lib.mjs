// Shared helpers for the Phase 0 probes. Read-only, no keys.
import { createHash } from 'node:crypto';
import { getBase58Encoder, getBase58Decoder } from '@solana/kit';

export const API = process.env.NOSANA_API ?? 'https://dashboard.k8s.prd.nos.ci/api';
export const RPC = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
export const JOBS_PROGRAM = 'nosJhNRqr2bc9g1nfGDcXXTXvYUmxD4cVwy2pMWhrYM';
// Gateways that honour ?format=raw. nosana.mypinata.cloud returns decoded JSON instead, so it can't be byte-checked.
export const GATEWAYS = ['https://gateway.pinata.cloud', 'https://ipfs.filebase.io', 'https://trustless-gateway.link'];

const b58enc = getBase58Encoder(); // string -> bytes
const b58dec = getBase58Decoder(); // bytes -> string
export const fromB58 = (s) => new Uint8Array(b58enc.encode(s));
export const toB58 = (b) => b58dec.decode(b);
export const sha256 = (b) => new Uint8Array(createHash('sha256').update(b).digest());
export const hex = (b) => Buffer.from(b).toString('hex');
export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

export async function fetchRetry(url, init = {}, tries = 5) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (err) {
      if (i >= tries) throw new Error(`${url}: ${err.message}`);
      await sleep(1000 * 2 ** (i - 1));
    }
  }
}

export async function getJson(url) {
  const res = await fetchRetry(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

let rpcId = 0;
export async function rpc(method, params) {
  for (let i = 1; ; i++) {
    const res = await fetchRetry(RPC, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
    });
    const body = await res.json();
    if (body.error && i < 5) { await sleep(1500 * i); continue; }
    if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
    await sleep(250); // stay well under the public RPC's limits
    return body.result;
  }
}

/** CIDv0 = base58(0x12 0x20 || sha256 digest). */
export const cidFromDigest = (digest) => toB58(Uint8Array.from([0x12, 0x20, ...digest]));
export function digestFromCid(cid) {
  const b = fromB58(cid);
  if (b.length !== 34 || b[0] !== 0x12 || b[1] !== 0x20) throw new Error(`Not a sha256 CIDv0: ${cid}`);
  return b.slice(2);
}

// --- tiny protobuf reader, enough for dag-pb and UnixFS ---
function varint(buf, pos) {
  let x = 0n, shift = 0n;
  for (;;) {
    if (pos >= buf.length) throw new Error('truncated varint');
    const b = buf[pos++];
    x |= BigInt(b & 0x7f) << shift;
    if (!(b & 0x80)) return [x, pos];
    shift += 7n;
    if (shift > 63n) throw new Error('varint too long');
  }
}
function fields(buf) {
  const out = [];
  let pos = 0;
  while (pos < buf.length) {
    let key; [key, pos] = varint(buf, pos);
    const field = Number(key >> 3n), wire = Number(key & 7n);
    if (wire === 0) { let v; [v, pos] = varint(buf, pos); out.push([field, v]); }
    else if (wire === 2) {
      let len; [len, pos] = varint(buf, pos);
      const end = pos + Number(len);
      if (end > buf.length) throw new Error('truncated field');
      out.push([field, buf.subarray(pos, end)]); pos = end;
    } else throw new Error(`unsupported wire type ${wire}`);
  }
  return out;
}

/** Fetch one raw block and check it hashes to the CID. */
export async function fetchBlock(cid, gateways = GATEWAYS) {
  let why = 'no gateway';
  for (const gateway of [gateways].flat()) {
    let res;
    try { res = await fetchRetry(`${gateway}/ipfs/${cid}?format=raw`, { headers: { accept: 'application/vnd.ipld.raw' } }, 3); }
    catch (e) { why = e.message; continue; }
    if (!res.ok) { why = `${gateway}: HTTP ${res.status}`; continue; }
    if (!/application\/vnd\.ipld\.raw/.test(res.headers.get('content-type') ?? '')) { why = `${gateway}: not a raw block (${res.headers.get('content-type')})`; continue; }
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { ok: true, gateway, bytes, match: hex(sha256(bytes)) === hex(digestFromCid(cid)) };
  }
  return { ok: false, why };
}
/** Rebuild a UnixFS file from its root CID, checking the hash of every block. */
export async function fetchFile(cid, gateway = GATEWAYS, depth = 0) {
  if (depth > 8) throw new Error('DAG too deep');
  const blk = await fetchBlock(cid, gateway);
  if (!blk.ok) return { ok: false, why: blk.why, blocks: 1, allMatch: false };
  if (depth === 0) fetchFile.lastGateway = blk.gateway;
  if (!blk.match) return { ok: true, allMatch: false, blocks: 1, data: null };
  const node = fields(blk.bytes);
  const links = node.filter(([f]) => f === 2).map(([, v]) => fields(v).find(([f]) => f === 1)?.[1]);
  const pbData = node.find(([f]) => f === 1)?.[1];
  const unixfs = pbData ? fields(pbData) : [];
  let data = unixfs.find(([f]) => f === 2)?.[1] ?? new Uint8Array();
  let blocks = 1, allMatch = true;
  for (const h of links) {
    const child = await fetchFile(toB58(h), gateway, depth + 1);
    blocks += child.blocks;
    if (!child.ok || !child.allMatch) return { ok: child.ok, why: child.why, allMatch: false, blocks };
    data = Buffer.concat([data, child.data]);
  }
  return { ok: true, allMatch, blocks, data: new Uint8Array(data) };
}

/** Pull the jobs-program instruction at `index` out of a transaction, in @solana/kit shape. */
export function instructionAt(tx, index) {
  const msg = tx.transaction.message;
  const keys = [...msg.accountKeys, ...(tx.meta?.loadedAddresses?.writable ?? []), ...(tx.meta?.loadedAddresses?.readonly ?? [])];
  const ix = msg.instructions[index];
  if (!ix) return null;
  return {
    programAddress: keys[ix.programIdIndex],
    accounts: ix.accounts.map((i) => ({ address: keys[i], role: 0 })),
    data: fromB58(ix.data),
  };
}

/** Canonical-ish deep equality for JSON values (key order ignored). */
export function sameJson(a, b) {
  const norm = (v) => (Array.isArray(v) ? v.map(norm) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm(v[k])])) : v);
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}
