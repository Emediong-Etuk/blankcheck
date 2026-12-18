import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { judge, type Evidence } from '../src/judge.js';
import { gate } from '../src/gate.js';

const anyJson = fc.jsonValue({ maxDepth: 4 });
const anyEvidence: fc.Arbitrary<Evidence> = fc.record({
  source: fc.constantFrom('chain+ipfs' as const, 'index' as const),
  found: fc.boolean(),
  state: fc.constantFrom('QUEUED' as const, 'RUNNING' as const, 'COMPLETED' as const, 'STOPPED' as const, null),
  resultOnChain: fc.constantFrom('empty' as const, 'present' as const, 'unknown' as const),
  bytes: fc.constantFrom('ok' as const, 'unreadable' as const, 'mismatch' as const, 'not-checked' as const),
  result: fc.oneof(anyJson, fc.constant(undefined), fc.record({
    status: fc.oneof(fc.constant('success'), fc.constant('failed'), fc.string()),
    opStates: fc.oneof(fc.array(fc.record({ exitCode: fc.oneof(fc.integer(), fc.constant(null), fc.string(), fc.double()) }, { requiredKeys: [] })), anyJson),
    errors: fc.oneof(fc.array(fc.oneof(fc.string(), anyJson)), anyJson),
  }, { requiredKeys: [] })),
});

/** The only shape that may ever be EXIT_0. */
function reallyClean(ev: Evidence): boolean {
  const r = ev.result as { status?: unknown; opStates?: unknown } | null;
  return ev.found && ev.state === 'COMPLETED' && ev.resultOnChain === 'present'
    && (ev.bytes === 'ok' || (ev.bytes === 'not-checked' && ev.source === 'index'))
    && typeof r === 'object' && r !== null && !Array.isArray(r)
    && typeof r.status === 'string' && r.status.toLowerCase() === 'success'
    && Array.isArray(r.opStates) && r.opStates.length > 0
    && r.opStates.every((o) => typeof o === 'object' && o !== null && (o as { exitCode?: unknown }).exitCode === 0);
}

describe('property: random and broken input never gives a false clean exit', () => {
  it('EXIT_0 only for a really clean record', () => {
    fc.assert(fc.property(anyEvidence, (ev) => {
      const v = judge(ev);
      if (v.code === 'EXIT_0') expect(reallyClean(ev)).toBe(true);
    }), { numRuns: 20_000 });
  });
  it('the gate passes only a clean record checked against Solana and IPFS', () => {
    fc.assert(fc.property(anyEvidence, fc.boolean(), (ev, allowKilled) => {
      const g = gate(judge(ev), { allowKilled });
      if (g.exit === 0) {
        expect(ev.source).toBe('chain+ipfs');
        expect(ev.bytes).toBe('ok');
      }
    }), { numRuns: 20_000 });
  });
  it('judge never throws, whatever the result holds', () => {
    fc.assert(fc.property(anyEvidence, (ev) => { judge(ev); }), { numRuns: 20_000 });
  });
});
