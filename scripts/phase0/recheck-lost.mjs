#!/usr/bin/env node
// Phase 0 review, item 3: re-check every LOST job in a saved scan with the stricter rule.
//   node scripts/phase0/recheck-lost.mjs <scan.json> <out.json> [verdict=LOST]
// With another verdict (e.g. BLANK) it lists the error kinds those jobs carry.
// Old rule: any error matching /failed to publish/i. New rule: an error starting
// "Failed to publish the job result" (the text built by outcomeOnlyResult() / pinResult()).
// Refetches each job, since scans don't store errors. The record may have changed since the scan.
import { readFileSync, writeFileSync } from 'node:fs';
import { API, getJson, sleep } from './lib.mjs';

const [scanFile, outFile, verdict = 'LOST'] = process.argv.slice(2);
const rows = JSON.parse(readFileSync(scanFile, 'utf8')).rows.filter((r) => r.verdict === verdict);
const OLD = /failed to publish/i;
const NEW = /^Failed to publish the job result\b/;
const text = (e) => (typeof e === 'string' ? e : JSON.stringify(e) ?? '');

const out = [];
let i = 0;
async function worker() {
  while (i < rows.length) {
    const r = rows[i++];
    try {
      const job = await getJson(`${API}/jobs/${r.address}`);
      const res = job.jobResult ?? {};
      const errors = (Array.isArray(res.errors) ? res.errors : []).map(text);
      out.push({
        address: r.address,
        stillSuccess: String(res.status ?? '').toLowerCase() === 'success',
        noOps: !Array.isArray(res.opStates) || res.opStates.length === 0,
        sameCid: job.ipfsResult === r.result,
        oldRule: errors.some((e) => OLD.test(e)),
        newRule: errors.some((e) => NEW.test(e)),
        errors,
      });
    } catch (err) {
      out.push({ address: r.address, error: err.message });
    }
    await sleep(100);
  }
}
await Promise.all(Array.from({ length: 4 }, worker));

const ok = out.filter((o) => !o.error);
const kinds = {};
for (const o of ok) for (const e of o.errors) { const k = e.replace(/:.*$/s, ''); kinds[k] = (kinds[k] ?? 0) + 1; }
const summary = {
  scan: scanFile, verdict, inScan: rows.length, refetched: ok.length, fetchErrors: out.length - ok.length,
  sameCidAsScan: ok.filter((o) => o.sameCid).length,
  matchOldRule: ok.filter((o) => o.oldRule).length,
  matchNewRule: ok.filter((o) => o.newRule).length,
  oldButNotNew: ok.filter((o) => o.oldRule && !o.newRule).map((o) => o.address),
  errorKinds: kinds,
  withNoErrors: ok.filter((o) => o.errors.length === 0).length,
  notCollected: ok.filter((o) => o.errors.some((e) => /^Results were not collected/.test(e))).length,
};
writeFileSync(outFile, JSON.stringify({ takenAt: new Date().toISOString(), summary, jobs: out }, null, 1));
console.log(JSON.stringify(summary, null, 1));
