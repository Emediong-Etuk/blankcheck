import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { gate, judge, type CheckReport } from '@blankcheck/core';
import { loadFixtures, replayFetch } from '../../core/test/replay.js';
import { checkUntilFinal, isFinal, parseDuration } from '../src/wait.js';
import { agentView, ansi, plain, renderReport } from '../src/report.js';
import { createServer } from '../src/mcp.js';

const fixtures = loadFixtures();
const byCode = (c: string) => fixtures.find((f) => f.report.verdict.code === c && f.report.verdict.source === 'chain+ipfs')!;

describe('parseDuration', () => {
  it('reads s, m, h and plain seconds', () => {
    expect(parseDuration('90s')).toBe(90);
    expect(parseDuration('30m')).toBe(1800);
    expect(parseDuration('2h')).toBe(7200);
    expect(parseDuration('45')).toBe(45);
  });
  it('refuses nonsense', () => {
    for (const bad of ['', 'soon', '-5m', '0', '8d', '1e9']) expect(() => parseDuration(bad)).toThrow();
  });
});

describe('--wait', () => {
  const report = (code: string, extra: Partial<CheckReport> = {}): CheckReport => ({
    ...byCode('EXIT_0').report, outages: [], ...extra,
    verdict: { ...byCode('EXIT_0').report.verdict, code: code as never, source: 'chain+ipfs' },
  });
  it('running and not-yet-indexed are not final', () => {
    expect(isFinal(report('RUNNING'), 0)).toBe(false);
    expect(isFinal(report('NOT_FOUND'), 0)).toBe(false);
  });
  it('completed with no result IS final once the complete window has passed (where the guide loops forever)', () => {
    const r = report('NO_RESULT', { proof: { ...byCode('EXIT_0').report.proof, finishTx: { signature: 's', instruction: 'end', slot: 1, blockTime: 1000 } } });
    expect(isFinal(r, 1000 + 60)).toBe(false);
    expect(isFinal(r, 1000 + 600)).toBe(true);
  });
  it('an index-only answer during an outage is not final', () => {
    const r = report('BLANK', { outages: ['Solana: down'] });
    r.verdict.source = 'index';
    expect(isFinal(r, 0)).toBe(false);
  });
  it('ends on a real NO_RESULT job instead of hanging', async () => {
    const f = byCode('NO_RESULT');
    const t = { now: f.report.checkedAt + 3600 };
    const { report: r, timedOut } = await checkUntilFinal(f.address, {
      fetch: replayFetch(f), now: () => t.now, retries: 0, waitSeconds: 600, pollSeconds: 1, sleep: async () => { t.now += 1; },
    });
    expect(timedOut).toBe(false);
    expect(r.verdict.code).toBe('NO_RESULT');
    expect(gate(r.verdict).exit).toBe(1);
  });
  it('gives up with timedOut after the wait', async () => {
    const f = byCode('EXIT_0');
    let polls = 0;
    const t = { now: 0 };
    const res = await checkUntilFinal(f.address, {
      fetch: async () => { polls++; throw new TypeError('offline'); }, now: () => t.now, retries: 0, waitSeconds: 60, pollSeconds: 20, sleep: async (ms) => { t.now += ms / 1000; },
    });
    expect(res.timedOut).toBe(true);
    expect(polls).toBeGreaterThan(1);
  });
});

describe('report', () => {
  it('shows every fixture without escape sequences, with colour off', () => {
    for (const f of fixtures) {
      const text = renderReport(f.report, plain);
      expect(text).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
      expect(text).toContain(f.report.verdict.label);
      expect(text).toContain(f.report.verdict.sourceLabel);
    }
  });
  it('neutralises hostile host text', () => {
    const base = byCode('BLANK').report;
    const evil: CheckReport = { ...base, verdict: { ...base.verdict, errors: ['\u001b]0;pwned\u0007\u001b[2Jclear\u202eevil'] }, notes: ['\u001b[31mred'] };
    const text = renderReport(evil, ansi);
    expect(text).not.toContain('\u001b]0');
    expect(text).not.toContain('\u001b[2J');
    expect(text).not.toContain('\u202e');
    expect(text).toContain('clear evil');
  });
  it('always shows the stop reason when there is one', () => {
    const f = fixtures.find((x) => x.report.verdict.stopReason)!;
    expect(renderReport(f.report, plain)).toContain('Stop:');
  });
  it('the agent view carries no logs or result text', () => {
    for (const f of fixtures) {
      const v = JSON.stringify(agentView(f.report, gate(f.report.verdict)));
      expect(v).not.toMatch(/"logs"|opStates|diagnostics/);
      expect(v.length).toBeLessThan(2500);
    }
  });
});

describe('MCP server', () => {
  async function connect(fetch: (u: string, i?: RequestInit) => Promise<Response>, now: number) {
    const server = createServer({ fetch, now: () => now, retries: 0 });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '0' });
    await Promise.all([server.connect(a), client.connect(b)]);
    return client;
  }
  it('offers exactly one read-only tool', async () => {
    const f = byCode('EXIT_0');
    const client = await connect(replayFetch(f), f.report.checkedAt);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(['check_job']);
    expect(tools[0]!.annotations?.readOnlyHint).toBe(true);
    expect(tools[0]!.annotations?.destructiveHint).toBe(false);
  });
  it('returns structured fields for a real job', async () => {
    for (const code of ['EXIT_0', 'BLANK', 'NONZERO', 'UNDELIVERED']) {
      const f = byCode(code);
      const client = await connect(replayFetch(f), f.report.checkedAt);
      const res = await client.callTool({ name: 'check_job', arguments: { job: f.address } });
      const s = res.structuredContent as { verdict: string; gate: number; clean: boolean; source: string };
      expect(s.verdict).toBe(code);
      expect(s.clean).toBe(s.gate === 0);
      expect(s.source).toBe('chain+ipfs');
      expect(JSON.stringify(res)).not.toMatch(/"logs"|opStates/);
    }
  });
  it('a bad job input is an error result, not a crash', async () => {
    const f = byCode('EXIT_0');
    const client = await connect(replayFetch(f), f.report.checkedAt);
    const res = await client.callTool({ name: 'check_job', arguments: { job: 'x'.repeat(40) } });
    expect(res.isError).toBe(true);
  });
});

describe('who ended the run', () => {
  it('the report and the agent view say who ended it, from the proof', () => {
    const base = { job: 'J', checkedAt: 0, indexVerdict: null, outages: [], notes: [] };
    const verdict = judge({ source: 'chain+ipfs', found: true, state: 'COMPLETED', resultOnChain: 'present', bytes: 'ok', result: { status: 'success', opStates: [] } });
    const proof = { finishTx: null, resultCid: null, bytesMatch: true, gateway: null, route: null, resultBytes: null, blocks: null, host: null, deployer: null, market: null,
      ended: { signature: 'SIG123', blockTime: 1, by: 'deployer' as const } };
    const text = renderReport({ ...base, verdict, proof }, plain);
    expect(text).toContain('Stopped by the deployer (end transaction SIG123)');
    expect(agentView({ ...base, verdict, proof }, gate(verdict)).endedBy).toBe('deployer');
    expect(agentView({ ...base, verdict, proof: { ...proof, ended: null } }, gate(verdict)).endedBy).toBeNull();
  });
});
