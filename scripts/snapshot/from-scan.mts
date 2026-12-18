#!/usr/bin/env -S npx tsx
// Build the Network page's snapshot from a saved scan. No account is named in the output.
//   npx tsx scripts/snapshot/from-scan.mts <scan.json> <recheck-blank.json> <out.json>
// The scan's BLANK rows are split per job using the saved re-check (evidence/phase0.md, R4):
// "Results were not collected…" and "Failed to post results…" become UNDELIVERED.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

const [scanPath, recheckPath, outPath] = process.argv.slice(2);
if (!scanPath || !recheckPath || !outPath) throw new Error('usage: from-scan.mts <scan.json> <recheck-blank.json> <out.json>');

interface Row { address: string; deployer: string; finishedAt: number; nosanaSays: string; verdict: string }
const raw = readFileSync(scanPath);
const scan = JSON.parse(raw.toString('utf8')) as { takenAt: string; source: string; rows: Row[] };
const recheck = JSON.parse(readFileSync(recheckPath, 'utf8')) as { jobs: { address: string; errors: unknown[] | null }[] };

const undelivered = new Set(
  recheck.jobs
    .filter((j) => (j.errors ?? []).some((e) => typeof e === 'string' && (/^Results were not collected before the timeout\./.test(e) || /^Failed to post results to /.test(e))))
    .map((j) => j.address),
);
const rows = scan.rows.map((r) => ({ ...r, verdict: r.verdict === 'BLANK' && undelivered.has(r.address) ? 'UNDELIVERED' : r.verdict }));

const ORDER = ['EXIT_0', 'NONZERO', 'BLANK', 'UNDELIVERED', 'LOST', 'FAILED', 'NO_RESULT', 'UNCLEAR'];
const NOTHING = new Set(['BLANK', 'UNDELIVERED', 'LOST']);

const byDeployer = new Map<string, number>();
for (const r of rows) byDeployer.set(r.deployer, (byDeployer.get(r.deployer) ?? 0) + 1);
const ranked = [...byDeployer.entries()].sort((a, b) => b[1] - a[1]).map(([d]) => d);

function group(skip: number) {
  const left = new Set(ranked.slice(skip));
  const g = rows.filter((r) => left.has(r.deployer));
  const counts = Object.fromEntries(ORDER.map((c) => [c, g.filter((r) => r.verdict === c).length]));
  const marked = g.filter((r) => r.nosanaSays === 'success');
  return {
    jobs: g.length,
    accounts: left.size,
    markedSuccess: marked.length,
    nothingBehind: marked.filter((r) => NOTHING.has(r.verdict)).length,
    counts,
  };
}

// A fixed sample, so the same snapshot always offers the same jobs: lowest sha256(address).
const sample = rows
  .map((r) => ({ r, k: createHash('sha256').update(r.address).digest('hex') }))
  .sort((a, b) => a.k.localeCompare(b.k))
  .slice(0, 300)
  .map(({ r }) => [r.address, r.verdict]);

const times = rows.map((r) => r.finishedAt).filter((t) => t > 0);
const snapshot = {
  v: 1,
  kind: 'saved-scan',
  note: 'From a scan saved in the BlankCheck repo, not a live scan.',
  scanFile: `evidence/scans/${basename(scanPath)}`,
  scanSha256: createHash('sha256').update(raw).digest('hex'),
  takenAt: scan.takenAt,
  source: scan.source,
  oldest: new Date(Math.min(...times) * 1000).toISOString(),
  newest: new Date(Math.max(...times) * 1000).toISOString(),
  biggestSharePct: Math.round((byDeployer.get(ranked[0]!)! / rows.length) * 1000) / 10,
  groups: { all: group(0), withoutBiggest: group(1), withoutTwoBiggest: group(2) },
  sample,
};
const out = JSON.stringify(snapshot);
writeFileSync(outPath, out);
console.log(`${outPath}: ${out.length} bytes`);
console.log(JSON.stringify({ ...snapshot, sample: `${sample.length} jobs` }, null, 1));
