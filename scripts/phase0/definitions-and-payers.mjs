#!/usr/bin/env node
// Phase 0 review, items 1 and 2: which on-chain job definition do jobs use, and who pays?
//   node scripts/phase0/definitions-and-payers.mjs [pages=20] [out.json]
// "Wallet-paid" means payer == project. That alone doesn't prove a user's wallet signed:
// a Nosana-held vault could be both. Jobs that share the deployment manager's definition
// are flagged, and each project's on-chain history is sampled for how it posts jobs.
import { writeFileSync } from 'node:fs';
import { API, getJson, sleep } from './lib.mjs';

const SHARED = 'QmZPu3Qq8eUpME3NrieQ1YFWrQm2xsyD4E4AMx3e3CuR85';
const CREDITS = 'crd2WxZ2UxFDhtitCpzVWNUxqu3rVjgzMwF8At9xePo';
const pages = Number(process.argv[2] ?? 20);
const outFile = process.argv[3] ?? 'evidence/phase0/definitions-and-payers.json';

let cursor = null; const jobs = [];
for (let p = 0; p < pages; p++) {
  const page = await getJson(`${API}/jobs?state=COMPLETED&limit=50${cursor ? `&cursor=${cursor}` : ''}`);
  jobs.push(...page.jobs); cursor = page.nextCursor;
  if (!cursor) break;
  await sleep(250);
}

const row = (j) => ({
  address: j.address, project: j.project, payer: j.payer, ipfsJob: j.ipfsJob, type: j.type,
  trigger: j.jobDefinition?.meta?.trigger ?? null,
  send: j.jobDefinition?.logistics?.send?.type ?? null, receive: j.jobDefinition?.logistics?.receive?.type ?? null,
  publicOps: Array.isArray(j.jobDefinition?.ops) ? j.jobDefinition.ops.length : null,
  metaKeys: Object.keys(j.jobDefinition?.meta ?? {}),
});
const rows = jobs.map(row);
const group = (f) => { const g = {}; for (const r of rows) { const k = f(r); g[k] = (g[k] ?? 0) + 1; } return g; };
const payKind = (r) => (r.payer === CREDITS ? 'credits' : r.payer === r.project ? 'payer==project' : 'other payer');

const summary = {
  jobs: rows.length,
  byPayment: group(payKind),
  byPaymentAndDefinition: group((r) => `${payKind(r)} | ${r.ipfsJob === SHARED ? 'shared definition' : 'own definition'}`),
  byPaymentAndLogistics: group((r) => `${payKind(r)} | ${r.type} | send=${r.send} receive=${r.receive} | public ops=${r.publicOps}`),
  metaKeysSeen: group((r) => r.metaKeys.join(',') || '(none)'),
  payerEqualsProjectAccounts: [...new Set(rows.filter((r) => payKind(r) === 'payer==project').map((r) => r.project))].map((p) => {
    const mine = rows.filter((r) => r.project === p);
    return { project: p, jobs: mine.length, sharedDefinition: mine.filter((r) => r.ipfsJob === SHARED).length, types: [...new Set(mine.map((r) => r.type))] };
  }),
};
writeFileSync(outFile, JSON.stringify({ takenAt: new Date().toISOString(), summary, rows }, null, 1));
console.log(JSON.stringify(summary, null, 1));
