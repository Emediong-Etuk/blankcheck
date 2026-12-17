#!/usr/bin/env node
// BlankCheck scan: what do finished Nosana jobs really show?
// Needs Node 18+. No install, no wallet, no API key. Read-only.
//   node scan.mjs            newest 1,000 completed jobs
//   node scan.mjs 5000       newest 5,000
//   node scan.mjs scan-….json   print the results of a saved scan again
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const API = process.env.NOSANA_API ?? 'https://dashboard.k8s.prd.nos.ci/api';
const PAGE = 50; // the API's maximum
const FAILED = new Set(['failed', 'init error', 'logistics-error', 'validation-error']);

export const LABELS = {
  EXIT_0: 'Shows exit code 0',
  BLANK: 'Says success, shows nothing that ran',
  LOST: 'Says success, result lost on upload',
  NONZERO: 'Says success, exit code is not 0',
  FAILED: 'Says failed',
  NO_RESULT: 'Completed with no result at all',
  UNCLEAR: 'Cannot tell from the public record',
};

/** One job in, one verdict out. Order matters: the first rule that fits wins. */
export function judge(job) {
  if (!job.ipfsResult) return 'NO_RESULT';
  const r = job.jobResult;
  if (!r || typeof r !== 'object') return 'UNCLEAR';
  const status = String(r.status ?? job.jobStatus ?? '').toLowerCase();
  if (FAILED.has(status)) return 'FAILED';
  if (status !== 'success') return 'UNCLEAR';
  const ops = Array.isArray(r.opStates) ? r.opStates : [];
  const errors = Array.isArray(r.errors) ? r.errors : [];
  if (ops.length === 0) {
    const lost = errors.some((e) => /failed to publish/i.test(typeof e === 'string' ? e : JSON.stringify(e) ?? ''));
    return lost ? 'LOST' : 'BLANK';
  }
  if (ops.some((o) => typeof o?.exitCode !== 'number')) return 'UNCLEAR';
  return ops.every((o) => o.exitCode === 0) ? 'EXIT_0' : 'NONZERO';
}

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function getJson(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (attempt >= 5) throw new Error(`Gave up on ${url}: ${err.message}`);
      await sleep(1000 * 2 ** (attempt - 1));
    }
  }
}

export async function scan(want, log = () => {}) {
  const seen = new Map();
  let cursor = null;
  while (seen.size < want) {
    const q = new URLSearchParams({ state: 'COMPLETED', limit: String(Math.min(PAGE, want - seen.size)) });
    if (cursor) q.set('cursor', cursor);
    const page = await getJson(`${API}/jobs?${q}`);
    const before = seen.size;
    for (const job of page.jobs ?? []) {
      if (job.state !== 2 || seen.has(job.address)) continue;
      seen.set(job.address, {
        address: job.address,
        deployer: job.project,
        host: job.node,
        finishedAt: job.timeEnd,
        nosanaSays: job.jobStatus,
        result: job.ipfsResult,
        exitCodes: (job.jobResult?.opStates ?? []).map((o) => o?.exitCode ?? null),
        verdict: judge(job),
      });
    }
    log(`${seen.size} / ${want}`);
    cursor = page.nextCursor;
    if (!cursor || seen.size === before) break;
    await sleep(250); // be polite to a free public API
  }
  return [...seen.values()];
}

export function summarise(rows) {
  const counts = Object.fromEntries(Object.keys(LABELS).map((k) => [k, 0]));
  const deployers = new Map();
  for (const r of rows) {
    counts[r.verdict]++;
    deployers.set(r.deployer, (deployers.get(r.deployer) ?? 0) + 1);
  }
  const success = rows.filter((r) => r.nosanaSays === 'success');
  const weak = success.filter((r) => r.verdict !== 'EXIT_0').length;
  return {
    jobs: rows.length,
    markedSuccess: success.length,
    successWithoutExit0: weak,
    successWithoutExit0Pct: success.length ? +((100 * weak) / success.length).toFixed(1) : 0,
    counts,
    distinctDeployers: deployers.size,
    biggestDeployerPct: rows.length ? +((100 * Math.max(...deployers.values())) / rows.length).toFixed(1) : 0,
    newest: rows.length ? new Date(Math.max(...rows.map((r) => r.finishedAt)) * 1000).toISOString() : null,
    oldest: rows.length ? new Date(Math.min(...rows.map((r) => r.finishedAt)) * 1000).toISOString() : null,
  };
}

/** "Success" with nothing behind it, after leaving out the `skip` biggest accounts. */
export function withoutBiggest(rows, skip) {
  const size = new Map();
  for (const r of rows) size.set(r.deployer, (size.get(r.deployer) ?? 0) + 1);
  const out = new Set([...size].sort((a, b) => b[1] - a[1]).slice(0, skip).map(([a]) => a));
  const kept = rows.filter((r) => !out.has(r.deployer));
  const success = kept.filter((r) => r.nosanaSays === 'success');
  const empty = success.filter((r) => r.verdict === 'BLANK' || r.verdict === 'LOST').length;
  return {
    jobs: kept.length,
    accounts: new Set(kept.map((r) => r.deployer)).size,
    markedSuccess: success.length,
    nothingBehindIt: empty,
    nothingBehindItPct: success.length ? +((100 * empty) / success.length).toFixed(1) : 0,
    accountsWithASuccess: new Set(success.map((r) => r.deployer)).size,
    accountsShowingACleanExit: new Set(success.filter((r) => r.verdict === 'EXIT_0').map((r) => r.deployer)).size,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const saved = /\.json$/i.test(process.argv[2] ?? '') ? process.argv[2] : null;
  const want = saved ? 1 : Number(process.argv[2] ?? 1000);
  if (!Number.isInteger(want) || want < 1) {
    console.error('Usage: node scan.mjs [number of jobs | saved scan file]');
    process.exit(2);
  }
  const rows = saved ? JSON.parse(readFileSync(saved, 'utf8')).rows : await scan(want, (m) => process.stderr.write(`\r${m} jobs read`));
  if (!saved) process.stderr.write('\n');
  const summary = summarise(rows);
  for (const [k, label] of Object.entries(LABELS)) {
    const n = summary.counts[k];
    console.log(`${String(n).padStart(6)}  ${((100 * n) / (rows.length || 1)).toFixed(1).padStart(5)}%  ${label}`);
  }
  console.log(`\nMarked success: ${summary.markedSuccess} of ${summary.jobs}`);
  console.log(`Of those, ${summary.successWithoutExit0} (${summary.successWithoutExit0Pct}%) do not show exit code 0`);
  console.log(`Distinct deployers: ${summary.distinctDeployers}; the biggest posted ${summary.biggestDeployerPct}%`);
  console.log('\n"Success" with nothing behind it (blank or lost):');
  const names = ['All jobs', 'Without the biggest account', 'Without the two biggest'];
  names.forEach((name, skip) => {
    const s = withoutBiggest(rows, skip);
    console.log(`  ${name.padEnd(28)} ${s.nothingBehindIt} of ${s.markedSuccess} (${s.nothingBehindItPct}%), ${s.jobs} jobs, ${s.accounts} accounts`);
  });
  const others = withoutBiggest(rows, 1);
  console.log(`  Of the ${others.accountsWithASuccess} other accounts with a success, ${others.accountsShowingACleanExit} had one that shows a clean exit`);
  if (saved) process.exit(0);
  const body = JSON.stringify({ takenAt: new Date().toISOString(), source: API, summary, rows }, null, 1);
  const file = `scan-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(file, body);
  console.log(`\nSaved ${file}\nsha256 ${createHash('sha256').update(body).digest('hex')}`);
}
