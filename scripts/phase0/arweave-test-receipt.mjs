#!/usr/bin/env node
// Phase 0, item 7: one test receipt on Arweave.
//   node scripts/phase0/arweave-test-receipt.mjs            dry run: build, sign, verify locally, print. Nothing is sent.
//   node scripts/phase0/arweave-test-receipt.mjs --upload   ALSO upload through Turbo's free tier (permanent!)
// The receipt is for a public BLANK job, so the "full result" committed to is the public one.
// It is signed by a fresh throwaway ed25519 key with no funds: it is a test, not a deployer seal.
import { generateKeyPairSync, randomBytes, createHash } from 'node:crypto';
import { writeFileSync, mkdirSync } from 'node:fs';
import canonicalize from 'canonicalize';
import { createData, SolanaSigner, DataItem } from '@dha-team/arbundles';
import { API, getJson, toB58, sleep, fetchRetry } from './lib.mjs';

const JOB = '4nfxSNr6NzMs8zHT6NpH5VGm8SednvF1CUPmkPh2CXZC';
const UPLOAD = process.argv.includes('--upload');
const OUT = 'evidence/phase0/arweave-test';

const job = await getJson(`${API}/jobs/${JOB}`);
const events = await getJson(`${API}/jobs/${JOB}/events`);
const fin = events.filter((e) => e.type === 'Finish' || e.type === 'Complete').at(-1);

// Commitment: SHA-256("blankcheck/v1" || 0x00 || salt || RFC 8785 JSON)
const salt = randomBytes(32);
const canon = canonicalize(job.jobResult);
const commitment = createHash('sha256').update(Buffer.concat([Buffer.from('blankcheck/v1'), Buffer.from([0]), salt, Buffer.from(canon, 'utf8')])).digest('hex');

const receipt = {
  v: 1,
  job: JOB, deployer: job.project, host: job.node, market: job.market,
  startedAt: job.timeStart, endedAt: job.timeEnd,
  finishTx: fin.signature,
  publicResultCid: job.ipfsResult, publicVerdict: 'BLANK',
  commitment,
  ops: [],
};
const body = canonicalize(receipt);
const tags = [
  { name: 'App-Name', value: 'BlankCheck' },
  { name: 'App-Version', value: '0.0.0-phase0' },
  { name: 'Content-Type', value: 'application/json' },
  { name: 'Nosana-Job', value: JOB },
  { name: 'BlankCheck-Purpose', value: 'phase0-test (not a deployer seal)' },
];

// Fresh ed25519 key, in memory only. Solana secret key format = seed(32) || public(32).
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const seed = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32);
const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
const signer = new SolanaSigner(toB58(Buffer.concat([seed, pub])));
const item = createData(body, signer, { tags });
await item.sign(signer);
const valid = await DataItem.verify(item.getRaw());

console.log('This is exactly what would become PUBLIC and PERMANENT on Arweave:\n');
console.log('Data:', JSON.stringify(receipt, null, 2));
console.log('Tags:', tags.map((t) => `${t.name}: ${t.value}`).join('\n      '));
console.log(`Signer (throwaway key, no funds): ${toB58(pub)}`);
console.log(`Data item id: ${item.id}   size: ${item.getRaw().length} bytes   signature valid locally: ${valid}`);
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/dry-run.json`, JSON.stringify({ at: new Date().toISOString(), id: item.id, size: item.getRaw().length, signer: toB58(pub), signatureValid: valid, receipt, tags }, null, 1));

if (!UPLOAD) {
  console.log('\nDry run only. Nothing was sent. Re-run with --upload after the owner says yes.');
  process.exit(0);
}

// --- Upload and time it ---
const { TurboFactory } = await import('@ardrive/turbo-sdk');
const turbo = TurboFactory.unauthenticated();
const t0 = Date.now();
const res = await turbo.uploadSignedDataItem({ dataItemStreamFactory: () => item.getRaw(), dataItemSizeFactory: () => item.getRaw().length });
const log = { uploadedAt: new Date(t0).toISOString(), id: res.id, turbo: res, readBack: {}, confirmedInBlock: null };
console.log(`\nUploaded: ${res.id}`);

for (const gw of ['https://arweave.net', 'https://turbo-gateway.com']) {
  for (let i = 0; i < 60; i++) {
    const r = await fetchRetry(`${gw}/raw/${res.id}`, {}, 2).catch(() => null);
    if (r?.ok) { const txt = await r.text(); log.readBack[gw] = { seconds: (Date.now() - t0) / 1000, same: txt === body }; break; }
    await sleep(5000);
  }
}
console.log('Read back:', log.readBack);

// Confirmation: the GraphQL bundledIn/block field appears once the bundle is mined.
const q = JSON.stringify({ query: `{ transaction(id: "${res.id}") { id block { height timestamp } bundledIn { id } } }` });
for (let i = 0; i < 240 && !log.confirmedInBlock; i++) {
  const r = await fetchRetry('https://arweave.net/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: q }, 2).catch(() => null);
  const b = r?.ok ? (await r.json()).data?.transaction : null;
  if (b?.block) log.confirmedInBlock = { height: b.block.height, blockTime: b.block.timestamp, secondsAfterUpload: b.block.timestamp - Math.floor(t0 / 1000), bundledIn: b.bundledIn?.id };
  else await sleep(30_000);
}
console.log('Confirmed:', log.confirmedInBlock ?? 'not within 2 hours');
writeFileSync(`${OUT}/upload.json`, JSON.stringify(log, null, 1));
