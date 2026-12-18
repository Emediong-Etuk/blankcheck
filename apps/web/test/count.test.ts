import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { countValue } from '../src/count.js';

describe('count-up', () => {
  it('never shows a value below 0 or above the final number, at any time', () => {
    fc.assert(fc.property(fc.double({ min: -1e6, max: 1e6, noNaN: true }), fc.double({ min: 0, max: 100, noNaN: true }), (elapsed, to) => {
      const v = countValue(elapsed, 900, to);
      return v >= 0 && v <= to;
    }), { numRuns: 20_000 });
  });
  it('a frame stamped before the start shows 0, not a negative number', () => {
    expect(countValue(-50, 900, 19.5)).toBe(0);
    expect(countValue(-50, 900, 19.5).toFixed(1)).toBe('0.0');
  });
  it('ends exactly on the final number and rises steadily', () => {
    expect(countValue(900, 900, 19.5)).toBe(19.5);
    expect(countValue(5000, 900, 19.5)).toBe(19.5);
    let prev = -1;
    for (let t = 0; t <= 900; t += 16) { const v = countValue(t, 900, 19.5); expect(v).toBeGreaterThanOrEqual(prev); prev = v; }
  });
  it('a zero duration shows the final number', () => {
    expect(countValue(0, 0, 62.7)).toBe(62.7);
  });
});
