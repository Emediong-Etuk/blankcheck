// Sources failing on purpose: gateways down, 429s, slow replies, half replies, wrong bytes,
// a lying index, Solana down. Each outcome must fail closed and say whose fault it was.
import { describe, expect, it } from 'vitest';
import { checkJob } from '../src/check.js';
import { gate } from '../src/gate.js';
import { loadFixtures, replayFetch, type Exchange, type Fixture } from './replay.js';

const all = loadFixtures();
const pick = (code: string, route?: string) => {
  const f = all.find((x) => x.report.verdict.code === code && x.report.verdict.source === 'chain+ipfs' && (!route || x.report.proof.route === route));
  if (!f) throw new Error(`no ${code} fixture`);
  return f;
};
const clean = pick('EXIT_0');
const isIpfs = (u: string) => u.includes('/ipfs/');
const isRaw = (u: string) => u.includes('?format=raw');
const isRpc = (x: Exchange) => x.method === 'POST';
const isIndex = (u: string) => u.includes('/api/jobs/');
const run = (f: Fixture, tamper: Parameters<typeof replayFetch>[1], extra: object = {}) =>
  checkJob(f.address, { fetch: replayFetch(f, tamper), now: () => f.report.checkedAt, retries: 1, timeoutMs: 300, ...extra });

describe('failure handling', () => {
  it('baseline: the clean fixture passes', async () => {
    const r = await run(clean, undefined);
    expect(r.verdict.code).toBe('EXIT_0');
    expect(gate(r.verdict).exit).toBe(0);
  });

  it('every gateway down → UNREADABLE, gate 2, reported as an outage', async () => {
    const r = await run(clean, (_x, u) => (isIpfs(u) ? 'drop' : undefined));
    expect(r.verdict.code).toBe('UNREADABLE');
    expect(gate(r.verdict).exit).toBe(2);
    expect(r.outages.join(' ')).toMatch(/IPFS/);
  });

  it('429 from every gateway → UNREADABLE, never a pass', async () => {
    const r = await run(clean, (_x, u) => (isIpfs(u) ? new Response('slow down', { status: 429 }) : undefined));
    expect(r.verdict.code).toBe('UNREADABLE');
    expect(gate(r.verdict).exit).toBe(2);
  });

  it('a reply slower than the time limit is an outage', async () => {
    const slow = (_x: Exchange, u: string) => (isIpfs(u) ? new Promise<'drop'>((ok) => setTimeout(() => ok('drop'), 400)) : undefined);
    const r = await run(clean, slow);
    expect(r.verdict.code).toBe('UNREADABLE');
  });

  it('half a reply (connection cut mid-body) → UNREADABLE, not MISMATCH', async () => {
    const half = (x: Exchange, u: string) => {
      if (!isIpfs(u)) return undefined;
      const stream = new ReadableStream<Uint8Array>({
        start(c) { c.enqueue(new Uint8Array([1, 2, 3])); c.error(new Error('connection reset')); },
      });
      return new Response(stream, { status: 200, headers: { 'content-type': x.contentType ?? '' } });
    };
    const r = await run(clean, half);
    expect(r.verdict.code).toBe('UNREADABLE');
  });

  it('wrong bytes from every raw gateway, file gateway down → MISMATCH, gate 1', async () => {
    const wrong = (x: Exchange, u: string) => {
      if (!isIpfs(u)) return undefined;
      if (!isRaw(u)) return 'drop' as const;
      return new Response(new TextEncoder().encode('{"status":"success","opStates":[{"exitCode":0}]}'), { status: 200, headers: { 'content-type': 'application/vnd.ipld.raw' } });
    };
    const r = await run(clean, wrong);
    expect(r.verdict.code).toBe('MISMATCH');
    expect(gate(r.verdict).exit).toBe(1);
    expect(r.proof.bytesMatch).toBe(false);
  });

  it('a file gateway serving altered JSON cannot fake a pass: the other routes win or it fails closed', async () => {
    const forged = (x: Exchange, u: string) => {
      if (!isIpfs(u)) return undefined;
      if (isRaw(u)) return 'drop' as const;
      return { ...x, text: (x.text ?? '').replace(/"exitCode":\s*\d+/g, '"exitCode":0') + ' ' };
    };
    const r = await run(pick('NONZERO'), forged);
    expect(r.verdict.code).not.toBe('EXIT_0');
    expect(gate(r.verdict).exit).not.toBe(0);
  });

  it('one raw gateway lying while another is honest → verdict stands, the lie is noted', async () => {
    const f = clean;
    let first = true;
    const tamper = (x: Exchange, u: string) => {
      if (!isIpfs(u)) return undefined;
      if (!isRaw(u)) return 'drop' as const;
      if (first) { first = false; return new Response(new Uint8Array([9, 9, 9]), { status: 200, headers: { 'content-type': 'application/vnd.ipld.raw' } }); }
      return undefined;
    };
    const r = await checkJob(f.address, { fetch: replayFetch(f, tamper), now: () => f.report.checkedAt, retries: 0, gateways: ['https://gateway.pinata.cloud', 'https://ipfs.filebase.io', 'https://trustless-gateway.link'] });
    if (r.verdict.code === 'EXIT_0') expect(r.notes.join(' ')).toMatch(/do not match/);
    else expect(['UNREADABLE', 'MISMATCH']).toContain(r.verdict.code); // only one honest gateway was recorded
  });

  it('a gateway that sends decoded JSON instead of a raw block is not trusted as raw', async () => {
    const tamper = (x: Exchange, u: string) => {
      if (!isIpfs(u)) return undefined;
      if (!isRaw(u)) return 'drop' as const;
      return new Response('{"status":"success"}', { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const r = await run(clean, tamper);
    expect(r.verdict.code).toBe('UNREADABLE');
  });

  it('Solana down → falls back to the index, labelled, and cannot pass', async () => {
    const r = await run(clean, (x) => (isRpc(x) ? 'drop' : undefined));
    expect(r.verdict.source).toBe('index');
    expect(r.verdict.sourceLabel).toBe("From Nosana's index only");
    expect(r.outages.join(' ')).toMatch(/Solana/);
    expect(gate(r.verdict).exit).toBe(2);
  });

  it('Solana answering null for the finish transaction → outage, index fallback, no pass', async () => {
    const nul = (x: Exchange) => (isRpc(x) && x.body?.includes('getTransaction') ? { ...x, text: '{"jsonrpc":"2.0","result":null,"id":1}' } : undefined);
    const r = await run(clean, nul);
    expect(r.outages.join(' ')).toMatch(/did not return transaction/);
    expect(r.notes.join(' ')).not.toMatch(/does not decode/);
    expect(r.verdict.source).toBe('index');
    expect(gate(r.verdict).exit).toBe(2);
  });

  it('a 429 from Solana is treated the same way', async () => {
    const r = await run(clean, (x) => (isRpc(x) ? new Response('{}', { status: 429 }) : undefined));
    expect(r.verdict.source).toBe('index');
    expect(gate(r.verdict).exit).toBe(2);
  });

  it('the index claims a different result CID → Solana wins, and the difference is noted', async () => {
    const lie = (x: Exchange, u: string) => {
      if (!u.endsWith(`/jobs/${clean.address}`)) return undefined;
      const rec = JSON.parse(x.text!);
      return { ...x, text: JSON.stringify({ ...rec, ipfsResult: 'QmNLei78zWmzUdbeRB3CiUfAizWUrbeeZh5K1rhAQKCh51' }) };
    };
    const r = await run(clean, lie);
    expect(r.verdict.code).toBe('EXIT_0');
    expect(r.notes.join(' ')).toMatch(/different result CID/);
  });

  it('the index points to a transaction for another job → ignored', async () => {
    const other = all.find((x) => x.address !== clean.address && x.report.proof.finishTx)!;
    const swap = (x: Exchange, u: string) => {
      if (!u.endsWith(`/jobs/${clean.address}/events`)) return undefined;
      return { ...x, text: JSON.stringify([{ type: 'Finish', signature: other.report.proof.finishTx!.signature, instructionIndex: 0 }]) };
    };
    // The other job's transaction is replayed from its own fixture.
    const both = replayFetch(clean, swap);
    const theirs = replayFetch(other);
    const fetch = (u: string, i?: RequestInit) => both(u, i).catch(() => theirs(u, i));
    const r = await checkJob(clean.address, { fetch, now: () => clean.report.checkedAt, retries: 0, timeoutMs: 300 });
    expect(r.notes.join(' ')).toMatch(/does not decode as this job/);
    // It then asks Solana itself; that isn't recorded here, so it falls back to the labelled index and can't pass.
    expect(r.verdict.source).toBe('index');
    expect(gate(r.verdict).exit).not.toBe(0);
  });

  it('a failed Solana transaction never counts as the outcome', async () => {
    const failed = (x: Exchange) => {
      if (!isRpc(x) || !x.body?.includes('getTransaction')) return undefined;
      const j = JSON.parse(x.text!);
      return { ...x, text: JSON.stringify({ ...j, result: { ...j.result, meta: { ...j.result.meta, err: { InstructionError: [0, 'Custom'] } } } }) };
    };
    const r = await run(clean, failed);
    expect(gate(r.verdict).exit).not.toBe(0);
  });

  it('the index is down but Solana is up → still checked against the chain', async () => {
    // Index unreachable; Solana's signature list is answered from the recorded finish transaction.
    const sig = clean.report.proof.finishTx!.signature;
    const base = replayFetch(clean, (_x, u) => (isIndex(u) ? 'drop' : undefined));
    const fetch = async (u: string, i?: RequestInit) => {
      if (isIndex(u)) throw new TypeError('fetch failed');
      if (typeof i?.body === 'string' && i.body.includes('getSignaturesForAddress')) {
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: [{ signature: sig, err: null }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return base(u, i);
    };
    const r = await checkJob(clean.address, { fetch, now: () => clean.report.checkedAt, retries: 0, timeoutMs: 300 });
    expect(r.verdict.code).toBe('EXIT_0');
    expect(r.verdict.source).toBe('chain+ipfs');
    expect(r.outages.join(' ')).toMatch(/Nosana's index/);
  });

  it('an oversized reply is refused, not read', async () => {
    const big = (_x: Exchange, u: string) => (isIpfs(u) ? new Response(new Uint8Array(3 * 1024 * 1024), { status: 200, headers: { 'content-type': 'application/vnd.ipld.raw' } }) : undefined);
    const r = await run(clean, big);
    expect(r.verdict.code).toBe('UNREADABLE');
  });

  it('an unknown job (index 404, no chain activity) is NOT_FOUND', async () => {
    const addr = '5ZWj7a1f8tWkjBESHKgrLmXshuXxqeY9SYcfbshpAqPG';
    const fetch = async (u: string, i?: RequestInit) => {
      if (isIndex(u)) return new Response('{"message":"not found"}', { status: 404, headers: { 'content-type': 'application/json' } });
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const r = await checkJob(addr, { fetch, retries: 0 });
    expect(r.verdict.code).toBe('NOT_FOUND');
    expect(gate(r.verdict).exit).toBe(2);
  });

  it('onStep reports each step in order, and a throwing callback cannot break the check', async () => {
    const fx = loadFixtures().find((f) => f.report.verdict.code === 'EXIT_0')!;
    const steps: string[] = [];
    const r = await checkJob(fx.address, { fetch: replayFetch(fx), now: () => fx.report.checkedAt, retries: 0, onStep: (s) => { steps.push(s); throw new Error('ui bug'); } });
    expect(steps).toEqual(['index', 'chain', 'bytes']);
    expect(r.verdict.code).toBe('EXIT_0');
  });

  describe('who ended the run (display only)', () => {
    const JOB = '4nfxSNr6NzMs8zHT6NpH5VGm8SednvF1CUPmkPh2CXZC';
    const END = '4f8D86iTgttPMJgEe34CxUtCHgiose2Aw6cPYzyDsyWEddK1H7yxJ1sDrc1qwPoYhznAuyZwGGPuX9yved3VWcPY';
    const fx = () => loadFixtures().find((f) => f.address === JOB)!;

    it('reads the end transaction on Solana: ended by the deployer, verdict and gate unchanged', async () => {
      const f = fx();
      const r = await checkJob(JOB, { fetch: replayFetch(f), now: () => f.report.checkedAt, retries: 0 });
      expect(r.proof.ended).toEqual({ signature: END, blockTime: 1797544999, by: 'deployer' });
      expect(r.verdict.code).toBe(f.report.verdict.code);
      expect(r.verdict.code).toBe('BLANK');
      expect(r.verdict.stopReason).toEqual(f.report.verdict.stopReason);
      expect(gate(r.verdict).exit).toBe(gate(f.report.verdict).exit);
      expect(r.outages).toEqual([]);
    });

    it('an end signed by an account that is not the deployer says so', async () => {
      const f = fx();
      const tamper = (x: Exchange) => (x.url.endsWith('/jobs/' + JOB) && x.text
        ? { ...x, text: JSON.stringify({ ...JSON.parse(x.text), project: '11111111111111111111111111111111' }) } : undefined);
      const r = await checkJob(JOB, { fetch: replayFetch(f, tamper), now: () => f.report.checkedAt, retries: 0 });
      expect(r.proof.ended?.by).toBe('other');
      expect(r.verdict.code).toBe('BLANK');
    });

    it('if the end transaction cannot be read, nothing else changes and no outage is reported', async () => {
      const f = fx();
      const tamper = (x: Exchange) => (x.body?.includes(END) ? 'drop' as const : undefined);
      const r = await checkJob(JOB, { fetch: replayFetch(f, tamper), now: () => f.report.checkedAt, retries: 0 });
      expect(r.proof.ended).toBeNull();
      expect(r.verdict.code).toBe('BLANK');
      expect(r.outages).toEqual([]);
    });

    it('a job ended with no result records who ended it', async () => {
      const f = loadFixtures().find((x) => x.report.verdict.code === 'NO_RESULT' && x.report.proof.finishTx?.instruction === 'end')!;
      const r = await checkJob(f.address, { fetch: replayFetch(f), now: () => f.report.checkedAt, retries: 0 });
      expect(r.proof.ended?.signature).toBe(f.report.proof.finishTx!.signature);
      expect(r.verdict.code).toBe('NO_RESULT');
    });
  });
});
