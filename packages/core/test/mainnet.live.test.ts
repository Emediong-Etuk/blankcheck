// Live checks against Nosana mainnet, Solana and IPFS. Run with: npm run test:live
// A source being down is reported as "their outage" and the test is skipped, not failed.
// A wrong verdict with every source up is "our bug" and fails.
import { describe, expect, it } from 'vitest';
import { checkJob } from '../src/check.js';
import { gate } from '../src/gate.js';

const KNOWN: [string, string, 0 | 1 | 2][] = [
  ['4nfxSNr6NzMs8zHT6NpH5VGm8SednvF1CUPmkPh2CXZC', 'BLANK', 1],
  ['5WFH9wnKuBV7LrwX3b52xPop8zYDQSTczpcGAL9mic6W', 'LOST', 1],
  ['2egD5B5qAXEHHHAkNQ7Ma8dxYwNF7P7n6Y7PJ8i2ASz2', 'NONZERO', 1],
  ['B9NrG31ua1cV3S243N9ffjkng4KDbpTR6mijq8iuKaH9', 'NONZERO', 1],
  ['DsPNtJSG1FX4mBCtJxpVdyUNkj1E8svGjAShZ4Us3sau', 'NO_RESULT', 1],
  ['CYr3r9e8GDq6WLC1teYBYUDb7iWuuHbibCZqjKZJUQVt', 'FAILED', 1],
  ['2bXZMEP7XAvPPm2B9p428cgENuiSLtYCj5opUjnsAViz', 'EXIT_0', 0],
  ['FsH34LW8H3tgTTrANrPrjGJkiQLiQ5ft8TFbpBWyaTen', 'UNDELIVERED', 1],
];

describe('mainnet', () => {
  for (const [job, code, exit] of KNOWN) {
    it(`${job.slice(0, 8)} is ${code}`, async (ctx) => {
      const r = await checkJob(job, { ...(process.env.SOLANA_RPC_URL ? { rpc: process.env.SOLANA_RPC_URL } : {}) });
      if (r.outages.length > 0) {
        console.warn(`their outage, skipped: ${r.outages.join('; ')}`);
        ctx.skip();
      }
      expect(r.verdict.source).toBe('chain+ipfs');
      expect(r.verdict.code).toBe(code);
      expect(gate(r.verdict).exit).toBe(exit);
      expect(r.proof.bytesMatch ?? null).toBe(code === 'NO_RESULT' ? null : true);
    }, 60_000);
  }
});
