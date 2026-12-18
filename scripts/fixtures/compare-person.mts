#!/usr/bin/env -S npx tsx
// Compare a person's answers on fixtures/person-label-sheet.md with judge() and the gate.
//   npx tsx scripts/fixtures/compare-person.mts [fixtures/person-label-sheet.md]
import { readFileSync } from 'node:fs';
import { gate } from '../../packages/core/src/index.ts';
import { loadFixtures } from '../../packages/core/test/replay.ts';

const file = process.argv[2] ?? 'fixtures/person-label-sheet.md';
const text = readFileSync(file, 'utf8');
const fx = new Map(loadFixtures().map((f) => [f.address, f]));
const TO_CODE: Record<string, string> = { CLEAN: 'EXIT_0', "CAN'T TELL": 'UNCLEAR', 'CANT TELL': 'UNCLEAR' };

let n = 0, labelAgree = 0, cleanAgree = 0, answered = 0;
for (const block of text.split(/^## /m).slice(1)) {
  const address = /`([1-9A-HJ-NP-Za-km-z]{32,44})`/.exec(block)?.[1];
  const label = /\*\*Your label:\*\*[ \t]*(.*)/.exec(block)?.[1]?.trim().toUpperCase() ?? '';
  const clean = /\*\*Would you call it clean\?\*\*[ \t]*(.*)/.exec(block)?.[1]?.trim().toLowerCase() ?? '';
  const f = address ? fx.get(address) : undefined;
  if (!f) continue;
  n++;
  if (!label) { console.log(`${address}: not answered`); continue; }
  answered++;
  const code = TO_CODE[label] ?? label;
  const judged = f.report.verdict.code;
  const passes = gate(f.report.verdict).exit === 0;
  const saysClean = clean.startsWith('y');
  if (code === judged) labelAgree++;
  if (saysClean === passes) cleanAgree++;
  if (code !== judged || saysClean !== passes) {
    console.log(`${address}: person ${label}/${saysClean ? 'clean' : 'not clean'}, BlankCheck ${judged}/gate ${gate(f.report.verdict).exit}`);
  }
}
console.log(`\n${answered} of ${n} answered. Labels agree: ${labelAgree}/${answered}. "Clean?" agrees with the gate: ${cleanAgree}/${answered}.`);
