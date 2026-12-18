#!/usr/bin/env node
// Phase 0 review, item 5: split a saved scan by UTC day of finishing and print each day three ways.
//   node scripts/phase0/by-day.mjs <scan.json>
// "Biggest" accounts are worked out within each day. First and last days are usually partial.
import { readFileSync } from 'node:fs';
import { summarise, withoutBiggest } from '../../scan.mjs';

const scan = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const days = new Map();
for (const r of scan.rows) {
  const d = new Date(r.finishedAt * 1000).toISOString().slice(0, 10);
  if (!days.has(d)) days.set(d, []);
  days.get(d).push(r);
}
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) : '-');
console.log(`Scan taken ${scan.takenAt}, ${scan.rows.length} jobs, split by UTC finishing day\n`);
console.log('Day         Jobs  Success  NoCleanExit  Blank  Lost  NonZero  Unclear | Nothing behind success: all | w/o biggest | w/o two | Accts  Biggest%');
for (const [d, rows] of [...days].sort()) {
  const s = summarise(rows);
  const w = [0, 1, 2].map((k) => withoutBiggest(rows, k));
  const cell = (x) => `${x.nothingBehindIt}/${x.markedSuccess} ${pct(x.nothingBehindIt, x.markedSuccess)}%`.padEnd(17);
  console.log(`${d}  ${String(s.jobs).padStart(5)}  ${String(s.markedSuccess).padStart(7)}  ${`${s.successWithoutExit0} ${s.successWithoutExit0Pct}%`.padStart(11)}  ${String(s.counts.BLANK).padStart(5)}  ${String(s.counts.LOST).padStart(4)}  ${String(s.counts.NONZERO).padStart(7)}  ${String(s.counts.UNCLEAR).padStart(7)} | ${cell(w[0])}| ${cell(w[1])}| ${cell(w[2])}| ${String(s.distinctDeployers).padStart(5)}  ${s.biggestDeployerPct}`);
}
