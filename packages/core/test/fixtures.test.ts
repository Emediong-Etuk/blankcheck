// Real jobs, replayed offline from fixtures/jobs. No network.
import { describe, expect, it } from 'vitest';
import { decodeJobsInstruction } from '@nosana/kit';
import { COMPLETE_DISCRIMINATOR, END_DISCRIMINATOR, FINISH_DISCRIMINATOR, STOP_DISCRIMINATOR } from '@nosana/jobs-program';
import { checkJob } from '../src/check.js';
import { DISCRIMINATORS, decodeOutcome, type RpcTransaction } from '../src/chain.js';
import { base58Decode, cidFromDigest, equalBytes, sha256 } from '../src/bytes.js';
import { fromIndexRecord, type IndexJob } from '../src/index-record.js';
import { oneBlockFile } from '../src/ipfs.js';
import { isCutShort, judge } from '../src/judge.js';
import { gate } from '../src/gate.js';
import { JOBS_PROGRAM } from '../src/verdicts.js';
import { bodyOf, FIXTURE_DIR, loadFixtures, replayFetch, type Fixture } from './replay.js';
import { readFileSync } from 'node:fs';

const fixtures = loadFixtures();
const nowOf = (f: Fixture) => () => f.report.checkedAt;
const indexRecord = (f: Fixture): IndexJob | null => {
  const x = f.exchanges.find((e) => e.url.endsWith(`/jobs/${f.address}`));
  return x && x.status === 200 ? (JSON.parse(x.text!) as IndexJob) : null;
};
const txs = (f: Fixture) => f.exchanges.filter((e) => e.body?.includes('"getTransaction"') && e.text).map((e) => ({
  sig: (JSON.parse(e.body!).params as [string])[0], tx: (JSON.parse(e.text!) as { result: RpcTransaction | null }).result,
})).filter((x): x is { sig: string; tx: RpcTransaction } => x.tx !== null);

describe('fixtures', () => {
  it('has at least 200 real jobs covering every verdict Nosana produces', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(200);
    const codes = new Set(fixtures.map((f) => f.report.verdict.code));
    for (const c of ['EXIT_0', 'BLANK', 'LOST', 'UNDELIVERED', 'NONZERO', 'FAILED', 'NO_RESULT', 'UNCLEAR']) expect(codes).toContain(c);
  });

  it('every fixture replays offline to the same verdict and proof', { timeout: 120_000 }, async () => {
    const diffs: string[] = [];
    for (const f of fixtures) {
      const r = await checkJob(f.address, { fetch: replayFetch(f), now: nowOf(f), retries: 0 });
      if (r.verdict.code !== f.report.verdict.code || r.verdict.source !== f.report.verdict.source || r.proof.resultCid !== f.report.proof.resultCid) {
        diffs.push(`${f.address}: recorded ${f.report.verdict.code}/${f.report.verdict.source}, replayed ${r.verdict.code}/${r.verdict.source}`);
      }
    }
    expect(diffs).toEqual([]);
  });

  it("judge on Nosana's index alone agrees with the chain check, except where bytes say otherwise", () => {
    const diffs: string[] = [];
    for (const f of fixtures) {
      const idx = judge(fromIndexRecord(indexRecord(f)));
      if (idx.code !== f.report.verdict.code) diffs.push(`${f.address}: index ${idx.code}, chain+ipfs ${f.report.verdict.code}`);
    }
    // On 222 jobs captured 18 Dec 2026 there were none. Any new one must be looked at, not tolerated.
    expect(diffs).toEqual([]);
  });

  it('agrees with the scan.mjs verdicts, apart from the documented BLANK → UNDELIVERED split', () => {
    const diffs = fixtures.filter((f) => f.scanVerdict && f.scanVerdict !== f.report.verdict.code
      && !(f.scanVerdict === 'BLANK' && f.report.verdict.code === 'UNDELIVERED'))
      .map((f) => `${f.address}: scan ${f.scanVerdict}, now ${f.report.verdict.code}`);
    expect(diffs).toEqual([]);
  });

  it('our discriminators equal @nosana/jobs-program', () => {
    expect(equalBytes(DISCRIMINATORS.finish, FINISH_DISCRIMINATOR)).toBe(true);
    expect(equalBytes(DISCRIMINATORS.complete, COMPLETE_DISCRIMINATOR)).toBe(true);
    expect(equalBytes(DISCRIMINATORS.end, END_DISCRIMINATOR)).toBe(true);
    expect(equalBytes(DISCRIMINATORS.stop, STOP_DISCRIMINATOR)).toBe(true);
  });

  it('our decoder agrees with @nosana/kit on every recorded transaction', () => {
    let n = 0;
    for (const f of fixtures) {
      for (const { tx } of txs(f)) {
        const ours = decodeOutcome(tx, f.address);
        const msg = tx.transaction.message;
        const keys = [...msg.accountKeys, ...(tx.meta?.loadedAddresses?.writable ?? []), ...(tx.meta?.loadedAddresses?.readonly ?? [])];
        const theirs = msg.instructions
          .filter((ix) => keys[ix.programIdIndex] === JOBS_PROGRAM && keys[ix.accounts[0]!] === f.address)
          .map((ix) => decodeJobsInstruction({ programAddress: keys[ix.programIdIndex] as never, accounts: ix.accounts.map((i) => ({ address: keys[i] as never, role: 0 })), data: base58Decode(ix.data) }))
          .find((d) => d && ['finish', 'complete', 'end', 'stop'].includes(d.name));
        expect(ours?.name).toBe(theirs?.name);
        const raw = (theirs?.data as { ipfsResult?: Uint8Array } | undefined)?.ipfsResult;
        if (raw) {
          const cid = cidFromDigest(Uint8Array.from(raw));
          expect(ours?.cid ?? 'QmNLei78zWmzUdbeRB3CiUfAizWUrbeeZh5K1rhAQKCh51').toBe(cid);
        }
        n++;
      }
    }
    expect(n).toBeGreaterThanOrEqual(200);
  });

  it('a file rebuilt as one block hashes to its CID for every recorded small file', async () => {
    let n = 0;
    for (const f of fixtures) {
      const cid = f.report.proof.resultCid;
      if (!cid) continue;
      const file = f.exchanges.find((e) => e.url.endsWith(`/ipfs/${cid}`) && e.status === 200);
      const raw = f.exchanges.find((e) => e.url.includes(`/ipfs/${cid}?format=raw`) && e.status === 200 && e.b64);
      if (file) {
        const digest = await sha256(oneBlockFile(bodyOf(file)));
        expect(cidFromDigest(digest)).toBe(cid);
        n++;
      }
      if (raw) expect(cidFromDigest(await sha256(bodyOf(raw)))).toBe(cid);
    }
    expect(n).toBeGreaterThan(0);
  });

  it('cut-short clean exits keep EXIT_0 but gate 1; --allow-killed passes them', () => {
    const cut = fixtures.filter((f) => isCutShort(f.report.verdict));
    expect(cut.length).toBeGreaterThan(0); // 6 on 18 Dec 2026
    for (const f of cut) {
      expect(f.report.verdict.code).toBe('EXIT_0');
      expect(gate(f.report.verdict).exit).toBe(1);
      expect(gate(f.report.verdict, { allowKilled: true }).exit).toBe(0);
    }
    const passed = fixtures.filter((f) => gate(f.report.verdict).exit === 0);
    expect(passed.every((f) => f.report.verdict.code === 'EXIT_0' && !isCutShort(f.report.verdict))).toBe(true);
  });

  it('50 labels by the AI agent (not a person) agree with judge()', () => {
    const hand = JSON.parse(readFileSync(`${FIXTURE_DIR}../hand-labels.json`, 'utf8')) as { labels: Record<string, string> };
    const entries = Object.entries(hand.labels);
    expect(entries).toHaveLength(50);
    const disagree = entries.filter(([a, l]) => fixtures.find((f) => f.address === a)?.report.verdict.code !== l)
      .map(([a, l]) => `${a}: hand ${l}, judge ${fixtures.find((f) => f.address === a)?.report.verdict.code}`);
    expect(disagree).toEqual([]);
  });
});
