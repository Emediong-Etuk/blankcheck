#!/usr/bin/env -S npx tsx
// Print the raw facts of 50 fixtures, without any verdict, for labelling by hand.
//   npx tsx scripts/fixtures/label-sheet.mts > fixtures/label-sheet.txt
// Every 4th fixture by address order, so the choice doesn't depend on verdicts.
import { loadFixtures } from '../../packages/core/test/replay.ts';

const all = loadFixtures();
const picked = all.filter((_, i) => i % 4 === 0).slice(0, 50);
for (const f of picked) {
  const idx = f.exchanges.find((e) => e.url.endsWith(`/jobs/${f.address}`));
  const rec = idx?.text ? JSON.parse(idx.text) : null;
  const cid = f.report.proof.resultCid;
  const file = cid ? f.exchanges.find((e) => e.url.endsWith(`/ipfs/${cid}`) && e.text) : null;
  const res = file?.text ? JSON.parse(file.text) : rec?.jobResult ?? null;
  const ops = Array.isArray(res?.opStates) ? res.opStates.map((o: { status?: string; exitCode?: unknown }) => `${o.status}/${JSON.stringify(o.exitCode)}`) : res?.opStates;
  console.log([
    `JOB ${f.address}`,
    `  chain: ${f.report.proof.finishTx?.instruction ?? 'no outcome tx'}, result CID ${cid ?? 'none'}, bytes ${f.report.proof.bytesMatch}`,
    `  result: status=${JSON.stringify(res?.status)} ops=${JSON.stringify(ops)} errors=${JSON.stringify(res?.errors ?? null).slice(0, 160)}`,
    `  timing: ran ${rec?.timeEnd && rec?.timeStart ? rec.timeEnd - rec.timeStart : '?'}s of ${rec?.timeout ?? '?'}s`,
  ].join('\n'));
}
