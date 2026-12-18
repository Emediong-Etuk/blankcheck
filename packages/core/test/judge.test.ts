import { describe, expect, it } from 'vitest';
import { deriveStopReason, isCutShort, judge, onlyKilled, type Evidence } from '../src/judge.js';
import { gate } from '../src/gate.js';
import { fromIndexRecord } from '../src/index-record.js';
import { VERDICT_ORDER, VERDICTS } from '../src/verdicts.js';

const base: Evidence = { source: 'chain+ipfs', found: true, state: 'COMPLETED', resultOnChain: 'present', bytes: 'ok', result: null };
const withResult = (result: unknown, extra: Partial<Evidence> = {}): Evidence => ({ ...base, result, ...extra });
const ok = (ops: unknown[], extra: Record<string, unknown> = {}) => ({ status: 'success', opStates: ops, ...extra });

describe('judge: rules in order', () => {
  it('NOT_FOUND when no source has the job', () => {
    expect(judge({ ...base, found: false }).code).toBe('NOT_FOUND');
  });
  it('RUNNING for queued and running', () => {
    expect(judge({ ...base, state: 'QUEUED' }).code).toBe('RUNNING');
    expect(judge({ ...base, state: 'RUNNING' }).code).toBe('RUNNING');
  });
  it('STOPPED when the chain says stopped', () => {
    expect(judge({ ...base, state: 'STOPPED' }).code).toBe('STOPPED');
  });
  it('UNCLEAR when the state is unknown', () => {
    expect(judge({ ...base, state: null }).code).toBe('UNCLEAR');
  });
  it('NO_RESULT when the chain records no result', () => {
    expect(judge({ ...base, resultOnChain: 'empty', result: ok([{ exitCode: 0 }]) }).code).toBe('NO_RESULT');
  });
  it('UNCLEAR when we do not know whether a result is on chain', () => {
    expect(judge({ ...base, resultOnChain: 'unknown' }).code).toBe('UNCLEAR');
  });
  it('UNREADABLE when bytes could not be fetched, even if a result object is present', () => {
    expect(judge(withResult(ok([{ exitCode: 0 }]), { bytes: 'unreadable' })).code).toBe('UNREADABLE');
  });
  it('MISMATCH when bytes do not hash to the CID', () => {
    expect(judge(withResult(ok([{ exitCode: 0 }]), { bytes: 'mismatch' })).code).toBe('MISMATCH');
  });
  it('a chain check that never fetched the bytes is UNCLEAR, not a pass', () => {
    expect(judge(withResult(ok([{ exitCode: 0 }]), { bytes: 'not-checked' })).code).toBe('UNCLEAR');
  });
  it('index-only evidence may be judged without bytes', () => {
    expect(judge(withResult(ok([{ exitCode: 0 }]), { source: 'index', bytes: 'not-checked' })).code).toBe('EXIT_0');
  });
  it('UNREADABLE when there is no result object at all', () => {
    expect(judge(withResult(undefined)).code).toBe('UNREADABLE');
  });
  it('UNCLEAR when the result is not an object', () => {
    for (const r of [null, 42, 'text', [1, 2], true]) expect(judge(withResult(r)).code).toBe('UNCLEAR');
  });
  it('FAILED for every failed status, any case', () => {
    for (const s of ['failed', 'FAILED', 'init error', 'logistics-error', 'Validation-Error']) {
      expect(judge(withResult({ status: s, opStates: [{ exitCode: 0 }] })).code).toBe('FAILED');
    }
  });
  it('UNCLEAR for any other status, or none', () => {
    for (const s of ['running', 'stopped', '', 'succes', undefined, 7]) {
      expect(judge(withResult({ status: s, opStates: [{ exitCode: 0 }] })).code).toBe('UNCLEAR');
    }
  });
  it('LOST only for the exact publish-result text', () => {
    expect(judge(withResult(ok([], { errors: ['Failed to publish the job result: fetch failed'] }))).code).toBe('LOST');
    expect(judge(withResult(ok([], { errors: ['Failed to publish the job API: x'] }))).code).toBe('BLANK');
    expect(judge(withResult(ok([], { errors: ['failed to publish the job result: lower case'] }))).code).toBe('BLANK');
  });
  it('UNDELIVERED for both delivery errors, with the reason shown', () => {
    const a = judge(withResult(ok([], { errors: ['Results were not collected before the timeout.'] })));
    expect(a.code).toBe('UNDELIVERED');
    expect(a.errors).toEqual(['Results were not collected before the timeout.']);
    expect(judge(withResult(ok([], { errors: ['Failed to post results to https://deployment-manager.k8s.prd.nos.ci/deployments/jobs/X/results.'] }))).code).toBe('UNDELIVERED');
  });
  it('LOST wins over UNDELIVERED when both appear', () => {
    expect(judge(withResult(ok([], { errors: ['Results were not collected before the timeout.', 'Failed to publish the job result: x'] }))).code).toBe('LOST');
  });
  it('BLANK with no errors, with an empty error, with other errors, and with no opStates field', () => {
    expect(judge(withResult(ok([]))).code).toBe('BLANK');
    expect(judge(withResult(ok([])))).toMatchObject({ notes: [] });
    expect(judge(withResult(ok([], { errors: [{}] }))).notes).toContain('An error was recorded, but it has no text.');
    expect(judge(withResult(ok([], { errors: [''] }))).notes).toContain('An error was recorded, but it has no text.');
    expect(judge(withResult(ok([], { errors: ['disk full'] }))).notes).toContain('Errors were recorded; they are shown below.');
    expect(judge(withResult({ status: 'success' })).code).toBe('BLANK');
    expect(judge(withResult({ status: 'success', opStates: 'nope' })).code).toBe('BLANK');
  });
  it('NONZERO for any non-zero exit, even next to missing ones', () => {
    expect(judge(withResult(ok([{ exitCode: 0 }, { exitCode: 1 }]))).code).toBe('NONZERO');
    expect(judge(withResult(ok([{ exitCode: -1 }]))).code).toBe('NONZERO');
    expect(judge(withResult(ok([{}, { exitCode: 143 }]))).code).toBe('NONZERO');
  });
  it('UNCLEAR when a step has no usable exit code', () => {
    for (const bad of [{}, { exitCode: null }, { exitCode: '0' }, { exitCode: 0.5 }, null, 'x']) {
      expect(judge(withResult(ok([{ exitCode: 0 }, bad]))).code).toBe('UNCLEAR');
    }
  });
  it('EXIT_0 only when every step exited 0', () => {
    const v = judge(withResult(ok([{ exitCode: 0 }, { exitCode: 0 }])));
    expect(v.code).toBe('EXIT_0');
    expect(v.exitCodes).toEqual([0, 0]);
    expect(v.sourceLabel).toBe('Checked against Solana and IPFS');
  });
  it('EXIT_0 after reaching the time limit says so', () => {
    const v = judge(withResult(ok([{ exitCode: 0, status: 'success' }]), { timing: { startedAt: 0, endedAt: 3000, timeout: 3000 } }));
    expect(v.code).toBe('EXIT_0');
    expect(v.stopReason?.kind).toBe('time-limit');
    expect(v.notes).toContain('Cut short: it exited with 0, but only after reaching its time limit.');
  });
  it('cleans hostile text in errors and status', () => {
    const v = judge(withResult({ status: 'success\u001b[31m', opStates: [], errors: ['\u001b[2Jboom\u202e<script>'] }));
    expect(v.code).toBe('UNCLEAR');
    expect(v.claimedStatus).toBe('success');
    expect(v.errors[0]).toBe('boom <script>');
  });
});

describe('deriveStopReason', () => {
  it('stopped beats everything', () => {
    expect(deriveStopReason([{ status: 'stopped' }], [143], { startedAt: 0, endedAt: 10, timeout: 10 })?.kind).toBe('stopped');
  });
  it('time limit from timing, with slack', () => {
    expect(deriveStopReason([], [], { startedAt: 0, endedAt: 2941, timeout: 3000 })?.kind).toBe('time-limit');
    expect(deriveStopReason([], [], { startedAt: 0, endedAt: 2939, timeout: 3000 })).toBeNull();
    expect(deriveStopReason([], [], { startedAt: 0, endedAt: 100, timeout: 0 })).toBeNull();
    expect(deriveStopReason([], [], { startedAt: null, endedAt: 100, timeout: 100 })).toBeNull();
    expect(deriveStopReason([], [], { startedAt: 0, endedAt: 9000, timeout: 7200 })?.text).toContain('2.5 hours');
    expect(deriveStopReason([], [], { startedAt: 0, endedAt: 100, timeout: 100 })?.text).toContain('100 seconds');
  });
  it('success with a non-zero exit means the host ended it', () => {
    expect(deriveStopReason([{ status: 'success' }], [137])?.kind).toBe('time-limit');
  });
  it('signals without a success status', () => {
    expect(deriveStopReason([{ status: 'failed' }], [137])).toMatchObject({ kind: 'host-failure' });
    expect(deriveStopReason([{ status: 'failed' }], [137])?.text).toContain('SIGKILL');
    expect(deriveStopReason([{ status: 'failed' }], [143])?.text).toContain('SIGTERM) and marked failed');
    expect(deriveStopReason([{}], [143])).toMatchObject({ kind: 'signal' });
    expect(deriveStopReason([{}], [143])?.text).toContain('SIGTERM');
  });
  it('nothing to say', () => {
    expect(deriveStopReason([{ status: 'failed' }], [1])).toBeNull();
    expect(deriveStopReason([], [])).toBeNull();
  });
});

describe('gate', () => {
  const v = (result: unknown, extra: Partial<Evidence> = {}) => judge(withResult(result, extra));
  it('every verdict has a default gate code', () => {
    for (const c of VERDICT_ORDER) expect([0, 1, 2]).toContain(VERDICTS[c].gate);
  });
  it('a clean exit from Solana and IPFS passes', () => {
    expect(gate(v(ok([{ exitCode: 0 }])))).toMatchObject({ exit: 0 });
  });
  it("a clean exit from the index alone can't pass", () => {
    const g = gate(v(ok([{ exitCode: 0 }]), { source: 'index', bytes: 'not-checked' }));
    expect(g.exit).toBe(2);
    expect(g.reasons.join(' ')).toContain("Only Nosana's index");
  });
  it('--allow-killed passes 137/143 only, and says so', () => {
    const killed = v(ok([{ exitCode: 0 }, { exitCode: 143 }]));
    expect(gate(killed).exit).toBe(1);
    const g = gate(killed, { allowKilled: true });
    expect(g.exit).toBe(0);
    expect(g.reasons.join(' ')).toContain('--allow-killed');
    expect(gate(v(ok([{ exitCode: 1 }, { exitCode: 143 }])), { allowKilled: true }).exit).toBe(1);
    expect(gate(v(ok([{ exitCode: 0 }])), { allowKilled: true }).reasons.join(' ')).not.toContain('--allow-killed');
  });
  it('a clean exit that was cut short (stopped or time limit) is gate 1, verdict unchanged', () => {
    const stopped = v(ok([{ exitCode: 0, status: 'stopped' }]));
    expect(stopped.code).toBe('EXIT_0');
    expect(stopped.notes.join(' ')).toContain('Cut short');
    expect(gate(stopped).exit).toBe(1);
    expect(gate(stopped).reasons.join(' ')).toContain('Cut short');
    const expired = v(ok([{ exitCode: 0, status: 'success' }]), { timing: { startedAt: 0, endedAt: 3600, timeout: 3600 } });
    expect(expired.code).toBe('EXIT_0');
    expect(gate(expired).exit).toBe(1);
  });
  it('--allow-killed accepts a cut-short clean exit, and says so', () => {
    const g = gate(v(ok([{ exitCode: 0, status: 'stopped' }])), { allowKilled: true });
    expect(g.exit).toBe(0);
    expect(g.reasons.join(' ')).toContain('--allow-killed');
  });
  it('--allow-killed still cannot pass a cut-short job from the index alone', () => {
    expect(gate(v(ok([{ exitCode: 0, status: 'stopped' }]), { source: 'index', bytes: 'not-checked' }), { allowKilled: true }).exit).toBe(2);
  });
  it('--allow-killed still cannot pass on index-only evidence', () => {
    expect(gate(v(ok([{ exitCode: 137 }]), { source: 'index', bytes: 'not-checked' }), { allowKilled: true }).exit).toBe(2);
  });
  it('isCutShort', () => {
    expect(isCutShort(v(ok([{ exitCode: 0, status: 'stopped' }])))).toBe(true);
    expect(isCutShort(v(ok([{ exitCode: 0 }])))).toBe(false);
    expect(isCutShort(v(ok([{ exitCode: 143, status: 'stopped' }])))).toBe(false);
  });
  it('onlyKilled', () => {
    expect(onlyKilled(v(ok([{ exitCode: 137 }])))).toBe(true);
    expect(onlyKilled(v(ok([{ exitCode: 0 }])))).toBe(false);
    expect(onlyKilled(v(ok([{ exitCode: 0 }, { exitCode: 2 }])))).toBe(false);
  });
});

describe('fromIndexRecord', () => {
  it('maps states and results', () => {
    expect(fromIndexRecord(null)).toMatchObject({ found: false, source: 'index' });
    expect(fromIndexRecord({ state: 2, ipfsResult: null })).toMatchObject({ state: 'COMPLETED', resultOnChain: 'empty' });
    expect(fromIndexRecord({ state: 1 })).toMatchObject({ state: 'RUNNING', resultOnChain: 'unknown' });
    expect(fromIndexRecord({ state: 9 })).toMatchObject({ state: null });
    expect(fromIndexRecord({})).toMatchObject({ state: null });
    expect(fromIndexRecord({ state: 2, ipfsResult: 'Qm', jobResult: null })).toMatchObject({ resultOnChain: 'present', result: undefined });
    expect(judge(fromIndexRecord({ state: 2, ipfsResult: 'Qm', jobResult: ok([{ exitCode: 0 }]) })).code).toBe('EXIT_0');
  });
});
