import { isAddress } from './bytes.js';
import { decodeOutcome, getTransaction, outcomesFromChain, type Outcome } from './chain.js';
import { fromIndexRecord, type IndexJob } from './index-record.js';
import { DEFAULT_GATEWAYS, fetchResult } from './ipfs.js';
import { judge, type Evidence, type Verdict } from './judge.js';
import { fetchJson, SourceError, type NetOptions } from './net.js';

export const DEFAULT_API = 'https://dashboard.k8s.prd.nos.ci/api';
export const DEFAULT_RPC = 'https://api.mainnet-beta.solana.com';

export interface CheckOptions extends NetOptions {
  api?: string;
  rpc?: string;
  gateways?: string[];
  fileGateways?: string[];
  /** Told when each step starts, so a page can show progress. Never given data. */
  onStep?: (step: 'index' | 'chain' | 'bytes') => void;
  /** Clock, in seconds. Injected so tests are repeatable. */
  now?: () => number;
}

/** What the result bytes proved, for the "proof" panel. */
export interface Proof {
  finishTx: { signature: string; instruction: string; slot: number; blockTime: number | null } | null;
  resultCid: string | null;
  /** Did every block we fetched hash to its CID? null when nothing was fetched. */
  bytesMatch: boolean | null;
  gateway: string | null;
  /** 'raw': raw blocks hashed. 'file': file rebuilt as one block and hashed. */
  route: 'raw' | 'file' | null;
  resultBytes: number | null;
  blocks: number | null;
  host: string | null;
  deployer: string | null;
  market: string | null;
  /**
   * Who ended the run, from the job's `end` transaction on Solana: shown as the stop reason when the
   * result itself records none. For display only: it never changes the verdict or the gate.
   */
  ended: { signature: string; blockTime: number | null; by: 'deployer' | 'other' } | null;
}

export interface CheckReport {
  job: string;
  checkedAt: number;
  verdict: Verdict;
  proof: Proof;
  /** The verdict from Nosana's index alone, for comparison. Never used for the gate. */
  indexVerdict: Verdict | null;
  /** Problems reaching sources, kept apart from the verdict: "their outage", not "our bug". */
  outages: string[];
  notes: string[];
}

export class InputError extends Error {}

/** Accepts an address, an explorer link, or text with spaces around it. */
export function parseJobInput(input: string): string {
  const s = String(input ?? '').trim();
  if (isAddress(s)) return s;
  const found = s.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/g) ?? [];
  const ok = [...new Set(found.filter(isAddress))];
  if (ok.length === 1) return ok[0]!;
  if (ok.length > 1) throw new InputError('That text holds more than one address. Paste just one job.');
  throw new InputError("That doesn't look like a Nosana job address or link.");
}

interface IndexEvent { type?: string; signature?: string; instructionIndex?: number }

/** Grace period after `end` during which a result may still be added by `complete`. */
export const COMPLETE_GRACE_SECONDS = 600;

export async function checkJob(input: string, opts: CheckOptions = {}): Promise<CheckReport> {
  const job = parseJobInput(input);
  const api = (opts.api ?? DEFAULT_API).replace(/\/$/, '');
  const rpc = opts.rpc ?? DEFAULT_RPC;
  const gateways = opts.gateways ?? DEFAULT_GATEWAYS;
  const now = opts.now ?? (() => Math.floor(Date.now() / 1000));
  const net: NetOptions = {
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
    ...(opts.retries !== undefined ? { retries: opts.retries } : {}),
  };
  const outages: string[] = [];
  const notes: string[] = [];

  const step = (s: 'index' | 'chain' | 'bytes') => { try { opts.onStep?.(s); } catch { /* a UI callback must never break a check */ } };
  // 1. Nosana's index: a hint and a comparison, never the source of a pass.
  step('index');
  // Both index reads at once.
  let record: IndexJob | null = null;
  let events: IndexEvent[] | null = null;
  let indexAnswered = false;
  const [rec, evs] = await Promise.allSettled([
    fetchJson(`${api}/jobs/${job}`, {}, net),
    fetchJson(`${api}/jobs/${job}/events`, {}, net),
  ]);
  if (rec.status === 'fulfilled') { record = rec.value as IndexJob; indexAnswered = true; }
  else if (rec.reason instanceof SourceError && rec.reason.kind === 'not-found') indexAnswered = true;
  else outages.push(`Nosana's index: ${(rec.reason as Error).message}`);
  if (record && evs.status === 'fulfilled' && Array.isArray(evs.value)) events = evs.value as IndexEvent[];
  else if (record && evs.status === 'rejected') outages.push(`Nosana's event index: ${(evs.reason as Error).message}`);
  const indexVerdict = indexAnswered ? judge(fromIndexRecord(record)) : null;

  // 2. Solana: find the outcome transaction.
  step('chain');
  let outcomes: Outcome[] = [];
  let chainOk = true;
  let chainActivity = false;
  try {
    // Only the transaction that matters: the last Finish/Complete, else the last End, else Stop.
    const ev = (Array.isArray(events) ? events : []).filter((e) => typeof e.signature === 'string');
    const last = (types: string[]) => [...ev].reverse().find((e) => types.includes(String(e.type)));
    const pick = last(['Finish', 'Complete']) ?? last(['End']) ?? last(['Stop']);
    const hinted = pick ? [pick] : [];
    if (hinted.length > 0) {
      for (const e of hinted) {
        // The public RPC sometimes answers null for a transaction it has; ask once more before giving up.
        let tx = await getTransaction(rpc, e.signature!, net);
        if (!tx) tx = await getTransaction(rpc, e.signature!, net);
        if (!tx) {
          outages.push(`Solana: the RPC did not return transaction ${e.signature!.slice(0, 16)}…`);
          throw new SourceError('transaction not returned', 'outage', rpc);
        }
        const o = decodeOutcome(tx, job, typeof e.instructionIndex === 'number' ? e.instructionIndex : undefined) ?? decodeOutcome(tx, job);
        if (o) outcomes.push(o);
        else notes.push('Nosana\'s index lists a transaction that does not decode as this job\'s outcome on Solana; it was ignored.');
      }
      chainActivity = true;
    }
    // Skip the (slow) scan only when the index says the job is still queued or running and lists no
    // outcome: that can only yield "Still going", which never passes the gate.
    const stillGoing = hinted.length === 0 && record !== null && events !== null && (record.state === 0 || record.state === 1);
    if (outcomes.length === 0 && !stillGoing) {
      // No usable hint: ask Solana for the job's own transactions.
      const r = await outcomesFromChain(rpc, job, net);
      outcomes = r.outcomes;
      chainActivity = r.anyActivity;
    }
  } catch (e) {
    chainOk = false;
    if ((e as Error).message !== 'transaction not returned') outages.push(`Solana: ${(e as Error).message}`);
  }

  const resultTx = [...outcomes].reverse().find((o) => o.name === 'finish' || o.name === 'complete') ?? null;
  const endTx = [...outcomes].reverse().find((o) => o.name === 'end') ?? null;
  const stopTx = outcomes.find((o) => o.name === 'stop') ?? null;
  const proof: Proof = {
    finishTx: null, resultCid: null, bytesMatch: null, gateway: null, route: null, resultBytes: null, blocks: null,
    host: null, deployer: record?.project ?? null, market: record?.market ?? null, ended: null,
  };
  // `end` is signed by the account that ended the run. Compare it with the job's deployer.
  const endedFrom = (o: Outcome): NonNullable<Proof['ended']> => ({
    signature: o.signature, blockTime: o.blockTime, by: o.host !== null && o.host === record?.project ? 'deployer' : 'other',
  });
  // When the result came later in a `complete`, read the earlier `end` too (alongside the bytes).
  const endEvent = Array.isArray(events) ? [...events].reverse().find((e) => e.type === 'End' && typeof e.signature === 'string') : undefined;
  const endedLater: Promise<Proof['ended']> = chainOk && resultTx?.name === 'complete' && !endTx && endEvent
    ? getTransaction(rpc, endEvent.signature!, net)
      .then((tx) => { const o = tx ? decodeOutcome(tx, job) : null; return o?.name === 'end' ? endedFrom(o) : null; })
      .catch(() => null)
    : Promise.resolve(null);

  // 3. Decide what the chain says, then fetch and hash the bytes.
  let ev: Evidence;
  const timing = { startedAt: record?.timeStart ?? null, endedAt: record?.timeEnd ?? null, timeout: record?.timeout ?? null };
  if (chainOk && (resultTx || endTx)) {
    const t = resultTx ?? endTx!;
    proof.finishTx = { signature: t.signature, instruction: t.name, slot: t.slot, blockTime: t.blockTime };
    proof.host = resultTx?.host ?? endTx?.host ?? null;
    proof.resultCid = resultTx?.cid ?? null;
    if (endTx) proof.ended = endedFrom(endTx);
    if (record?.ipfsResult && proof.resultCid && record.ipfsResult !== proof.resultCid) {
      notes.push("Nosana's index shows a different result CID from the one on Solana. Solana's is used.");
    }
    if (!proof.resultCid) {
      ev = { source: 'chain+ipfs', found: true, state: 'COMPLETED', resultOnChain: 'empty', bytes: 'not-checked', result: undefined, timing };
      const since = endTx?.blockTime != null ? now() - endTx.blockTime : null;
      if (!resultTx && since !== null && since < COMPLETE_GRACE_SECONDS) {
        notes.push(`The job ended ${since} seconds ago. Some jobs get their result a little later, so this may still change.`);
      }
    } else {
      step('bytes');
      const got = await fetchResult(proof.resultCid, { gateways, ...(opts.fileGateways ? { fileGateways: opts.fileGateways } : {}), net });
      notes.push(...got.notes);
      if (got.status === 'ok') {
        Object.assign(proof, { bytesMatch: true, gateway: got.gateway, route: got.route, resultBytes: got.size, blocks: got.blocks });
        ev = { source: 'chain+ipfs', found: true, state: 'COMPLETED', resultOnChain: 'present', bytes: 'ok', result: got.json, timing };
      } else if (got.status === 'mismatch') {
        proof.bytesMatch = false;
        ev = { source: 'chain+ipfs', found: true, state: 'COMPLETED', resultOnChain: 'present', bytes: 'mismatch', result: undefined, timing };
      } else {
        outages.push(`IPFS: ${got.why}`);
        ev = { source: 'chain+ipfs', found: true, state: 'COMPLETED', resultOnChain: 'present', bytes: 'unreadable', result: undefined, timing };
      }
    }
  } else if (chainOk && stopTx) {
    proof.finishTx = { signature: stopTx.signature, instruction: 'stop', slot: stopTx.slot, blockTime: stopTx.blockTime };
    ev = { source: 'chain+ipfs', found: true, state: 'STOPPED', resultOnChain: 'unknown', bytes: 'not-checked', result: undefined, timing };
  } else if (chainOk && !record && indexAnswered && !chainActivity) {
    ev = { source: 'chain+ipfs', found: false, state: null, resultOnChain: 'unknown', bytes: 'not-checked', result: undefined };
  } else {
    // Not finished on chain yet, or Solana could not be read: fall back to the index, clearly labelled.
    ev = fromIndexRecord(record);
    if (!record && !indexAnswered) ev = { ...ev, found: true, state: null };
    if (chainOk) notes.push('No finishing transaction was found on Solana yet.');
  }

  proof.ended ??= await endedLater;
  return { job, checkedAt: now(), verdict: judge(ev), proof, indexVerdict, outages, notes };
}
