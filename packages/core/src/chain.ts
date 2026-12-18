// Read a job's outcome straight from its Solana transactions. The finish/complete
// transaction is the source of truth: it survives the job account being closed.
import { base58Decode, cidFromDigest, equalBytes } from './bytes.js';
import { fetchJson, SourceError, type NetOptions } from './net.js';
import { EMPTY_RESULT_CID, JOBS_PROGRAM } from './verdicts.js';

// 8-byte Anchor discriminators, from @nosana/jobs-program 3.2.1 (checked against it in tests).
export const DISCRIMINATORS = {
  finish: Uint8Array.from([67, 74, 170, 132, 125, 233, 182, 37]),
  complete: Uint8Array.from([0, 77, 224, 147, 136, 25, 88, 76]),
  end: Uint8Array.from([180, 160, 249, 217, 194, 121, 70, 16]),
  stop: Uint8Array.from([42, 133, 32, 60, 171, 253, 184, 155]),
} as const;
export type OutcomeName = keyof typeof DISCRIMINATORS;

/** Position of the signing host ("authority") in each instruction's account list. */
const AUTHORITY_INDEX: Partial<Record<OutcomeName, number>> = { finish: 8, end: 7, complete: 1 };

export interface RpcTransaction {
  slot: number;
  blockTime: number | null;
  meta: { err: unknown; loadedAddresses?: { writable?: string[]; readonly?: string[] } } | null;
  transaction: {
    signatures: string[];
    message: { accountKeys: string[]; instructions: { programIdIndex: number; accounts: number[]; data: string }[] };
  };
}

export interface Outcome {
  name: OutcomeName;
  signature: string;
  slot: number;
  blockTime: number | null;
  /** The result CID recorded on chain; null when the chain records no result. */
  cid: string | null;
  /** The account that signed for the host, if this instruction names one. */
  host: string | null;
}

export async function rpcCall<T>(rpc: string, method: string, params: unknown[], net: NetOptions): Promise<T> {
  const body = (await fetchJson(rpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }, net)) as { result?: T; error?: { message?: string } };
  if (body.error) throw new SourceError(`Solana RPC error: ${String(body.error.message ?? 'unknown').slice(0, 120)}`, 'bad-reply', rpc);
  return body.result as T;
}

export function getTransaction(rpc: string, signature: string, net: NetOptions): Promise<RpcTransaction | null> {
  return rpcCall<RpcTransaction | null>(rpc, 'getTransaction', [signature, { encoding: 'json', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }], net);
}

/**
 * Find the jobs-program instruction for `job` in a transaction and decode it.
 * Checks the program, the job account and that the transaction succeeded.
 */
export function decodeOutcome(tx: RpcTransaction, job: string, index?: number): Outcome | null {
  if (tx.meta?.err) return null;
  const msg = tx.transaction.message;
  const keys = [...msg.accountKeys, ...(tx.meta?.loadedAddresses?.writable ?? []), ...(tx.meta?.loadedAddresses?.readonly ?? [])];
  const candidates = index === undefined ? msg.instructions.map((_, i) => i) : [index];
  for (const i of candidates) {
    const ix = msg.instructions[i];
    if (!ix || keys[ix.programIdIndex] !== JOBS_PROGRAM) continue;
    if (keys[ix.accounts[0] ?? -1] !== job) continue;
    let data: Uint8Array;
    try { data = base58Decode(ix.data); } catch { continue; }
    const disc = data.subarray(0, 8);
    const name = (Object.keys(DISCRIMINATORS) as OutcomeName[]).find((n) => equalBytes(DISCRIMINATORS[n], disc));
    if (!name) continue;
    let cid: string | null = null;
    if (name === 'finish' || name === 'complete') {
      if (data.length !== 40) continue;
      const c = cidFromDigest(data.subarray(8, 40));
      cid = c === EMPTY_RESULT_CID ? null : c;
    }
    const ai = AUTHORITY_INDEX[name];
    const host = ai === undefined ? null : (keys[ix.accounts[ai] ?? -1] ?? null);
    return { name, signature: tx.transaction.signatures[0] ?? '', slot: tx.slot, blockTime: tx.blockTime, cid, host };
  }
  return null;
}

/** Without Nosana's index: list the job's transactions on chain and decode them. */
export async function outcomesFromChain(rpc: string, job: string, net: NetOptions, limit = 15): Promise<{ outcomes: Outcome[]; anyActivity: boolean }> {
  const sigs = await rpcCall<{ signature: string; err: unknown }[]>(rpc, 'getSignaturesForAddress', [job, { limit, commitment: 'confirmed' }], net);
  const outcomes: Outcome[] = [];
  for (const s of sigs) {
    if (s.err) continue;
    let tx: RpcTransaction | null = null;
    try { tx = await getTransaction(rpc, s.signature, net); } catch (e) {
      if (e instanceof SourceError && e.kind === 'outage') throw e;
      continue; // a transaction we can't read is not this job's outcome
    }
    const o = tx ? decodeOutcome(tx, job) : null;
    if (o) outcomes.push(o);
  }
  outcomes.sort((a, b) => a.slot - b.slot);
  return { outcomes, anyActivity: sigs.length > 0 };
}
