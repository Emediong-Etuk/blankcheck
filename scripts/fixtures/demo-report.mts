#!/usr/bin/env -S npx tsx
// The home page's demo receipt: a real blank job, replayed from its saved fixture (no network).
//   npx tsx scripts/fixtures/demo-report.mts > apps/web/src/demo-blank.json
import { checkJob } from '../../packages/core/src/index.ts';
import { loadFixtures, replayFetch } from '../../packages/core/test/replay.ts';

const JOB = '4nfxSNr6NzMs8zHT6NpH5VGm8SednvF1CUPmkPh2CXZC';
const fx = loadFixtures().find((f) => f.address === JOB);
if (!fx) throw new Error('fixture missing');
const r = await checkJob(JOB, { fetch: replayFetch(fx), now: () => fx.report.checkedAt, retries: 0 });
if (r.verdict.code !== 'BLANK' || r.verdict.source !== 'chain+ipfs' || r.proof.bytesMatch !== true) throw new Error('demo job is not a checked blank');
process.stdout.write(JSON.stringify({ capturedAt: fx.capturedAt, report: r }) + '\n');
