#!/usr/bin/env -S npx tsx
// A labelling sheet for a person: 15 real jobs, plain facts, no verdicts.
//   npx tsx scripts/fixtures/person-sheet.mts > fixtures/person-label-sheet.md
// Picks 2 jobs of each kind (plus one cut-short clean exit), then sorts by address so the
// order gives nothing away. Compare answers with: npx tsx scripts/fixtures/compare-person.mts
import { loadFixtures } from '../../packages/core/test/replay.ts';

const all = loadFixtures();
const want: Record<string, number> = { EXIT_0: 2, BLANK: 2, LOST: 2, UNDELIVERED: 2, NONZERO: 2, FAILED: 2, NO_RESULT: 1, UNCLEAR: 1 };
const picks = new Set<string>(['DevjwrML3PdSHktQ2b4v8eca89ttm9gtN5CBeZu9GicU']);
for (const [code, n] of Object.entries(want)) {
  all.filter((f) => f.report.verdict.code === code && !picks.has(f.address)).filter((_, i) => i % 7 === 3).slice(0, n).forEach((f) => picks.add(f.address));
}
const rows = all.filter((f) => picks.has(f.address)).sort((a, b) => a.address.localeCompare(b.address));

const plain = (f: (typeof all)[number]): string[] => {
  const idx = f.exchanges.find((e) => e.url.endsWith(`/jobs/${f.address}`));
  const rec = idx?.text ? JSON.parse(idx.text) : null;
  const cid = f.report.proof.resultCid;
  const file = cid ? f.exchanges.find((e) => e.url.endsWith(`/ipfs/${cid}`) && e.text) : null;
  const res = file?.text ? JSON.parse(file.text) : rec?.jobResult ?? null;
  const ops: { status?: string; exitCode?: unknown }[] = Array.isArray(res?.opStates) ? res.opStates : [];
  const errs: string[] = Array.isArray(res?.errors) ? res.errors.map((e: unknown) => (typeof e === 'string' ? e : JSON.stringify(e))) : [];
  const ran = rec?.timeEnd && rec?.timeStart ? rec.timeEnd - rec.timeStart : null;
  return [
    cid ? `A result was recorded on Solana (bytes checked: ${f.report.proof.bytesMatch ? 'they match' : 'no'}).` : 'The job ended on Solana, but **no result was ever recorded**.',
    res ? `The result says status: **${JSON.stringify(res.status ?? null)}**.` : 'There is no result to read.',
    res ? (ops.length ? `Steps that ran: ${ops.map((o, i) => `step ${i + 1} status "${o.status ?? '?'}", exit code ${o.exitCode ?? 'none'}`).join('; ')}.` : 'It lists **no steps** that ran.') : '',
    errs.length ? `Errors: ${errs.map((e) => `"${e.slice(0, 140)}"`).join('; ')}` : '',
    ran !== null ? `It ran ${ran} seconds; its time limit was ${rec.timeout} seconds.` : '',
  ].filter(Boolean);
};

const out: string[] = [];
out.push('# Label these 15 jobs yourself', '');
out.push('For each job, read the facts and write **one label** in the "Your label" line. No verdicts are shown. Don\'t look the jobs up first.', '');
out.push('| Label | Use it when |', '|---|---|');
out.push('| CLEAN | Status success, and every step exited with code 0 |');
out.push('| BLANK | Status success, but no steps are listed |');
out.push('| LOST | Status success, no steps, and the error says the result could not be published |');
out.push('| UNDELIVERED | Status success, no steps, and the error says the result never reached its owner |');
out.push('| NONZERO | Status success, but a step exited with a code other than 0 |');
out.push('| FAILED | The status says failed |');
out.push('| NO_RESULT | No result was ever recorded |');
out.push("| CAN'T TELL | None of the above fits |", '');
out.push('Also write **yes** in "Would you call it clean?" only if you would trust this job\'s result as finished properly.', '');
rows.forEach((f, i) => {
  out.push(`## ${i + 1}. \`${f.address}\``, '');
  for (const line of plain(f)) out.push(`- ${line}`);
  out.push('', '**Your label:** ', '', '**Would you call it clean?** ', '');
});
console.log(out.join('\n'));
console.error(`picked ${rows.length}`);
