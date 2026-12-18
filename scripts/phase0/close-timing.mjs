#!/usr/bin/env node
// Phase 0, item 3: time between a job finishing and its on-chain account being closed.
//   node scripts/phase0/close-timing.mjs <scan.json> [out.json]
// Picks 50 jobs that finished at least 6 hours before the scan, spread evenly over it.
// Times come from Nosana's event index; 10 are cross-checked against Solana's own block times.
import { readFileSync, writeFileSync } from 'node:fs';
import { API, getJson, rpc, sleep } from './lib.mjs';

const [scanFile, outFile = 'evidence/phase0/close-timing.json'] = process.argv.slice(2);
const scan = JSON.parse(readFileSync(scanFile, 'utf8'));
const cutoff = Date.parse(scan.takenAt) / 1000 - 6 * 3600;
const pool = scan.rows.filter((r) => r.finishedAt < cutoff);
const step = Math.floor(pool.length / 50);
const picks = Array.from({ length: 50 }, (_, i) => pool[i * step]);

const jobs = [];
for (const r of picks) {
  const ev = await getJson(`${API}/jobs/${r.address}/events`);
  const done = ev.filter((e) => ['Finish', 'End', 'Complete'].includes(e.type));
  const finish = done[0];
  const close = ev.find((e) => e.type === 'CleanAdmin' || e.type === 'Close' || e.type === 'Clean');
  jobs.push({
    address: r.address, verdict: r.verdict, events: ev.map((e) => e.type),
    finishedAt: finish?.blockTime ?? null, finishSig: finish?.signature ?? null,
    closedAt: close?.blockTime ?? null, closeSig: close?.signature ?? null,
    secondsToClose: finish && close ? close.blockTime - finish.blockTime : null,
  });
  await sleep(150);
}

// Cross-check: Solana's block time for 10 close transactions, and that the account is gone now.
const checks = [];
for (const j of jobs.filter((x) => x.closeSig).slice(0, 10)) {
  const tx = await rpc('getTransaction', [j.closeSig, { encoding: 'json', maxSupportedTransactionVersion: 0 }]);
  const acct = await rpc('getAccountInfo', [j.address, { encoding: 'base64' }]);
  checks.push({ address: j.address, indexBlockTime: j.closedAt, solanaBlockTime: tx?.blockTime ?? null, same: tx?.blockTime === j.closedAt, accountGoneNow: acct.value === null });
}

const secs = jobs.map((j) => j.secondsToClose).filter((x) => x !== null).sort((a, b) => a - b);
const med = secs.length ? (secs.length % 2 ? secs[(secs.length - 1) / 2] : (secs[secs.length / 2 - 1] + secs[secs.length / 2]) / 2) : null;
const summary = {
  sampled: jobs.length, closed: secs.length, notClosed: jobs.length - secs.length,
  notClosedVerdicts: jobs.filter((j) => j.secondsToClose === null).map((j) => j.verdict),
  medianMinutes: med === null ? null : +(med / 60).toFixed(1),
  minMinutes: secs.length ? +(secs[0] / 60).toFixed(1) : null,
  maxMinutes: secs.length ? +(secs.at(-1) / 60).toFixed(1) : null,
  crossChecked: checks.length, crossCheckAgree: checks.filter((c) => c.same && c.accountGoneNow).length,
};
writeFileSync(outFile, JSON.stringify({ takenAt: new Date().toISOString(), scan: scanFile, summary, checks, jobs }, null, 1));
console.log(JSON.stringify(summary, null, 1));
console.log(`Saved ${outFile}`);
