#!/usr/bin/env node
// Phase 0, item 2: for jobs with different verdicts, decode the result hash from the
// Solana transaction, rebuild the CID, fetch the raw IPFS blocks and check their hashes.
//   node scripts/phase0/chain-and-bytes.mjs <scan.json> [out.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { decodeJobsInstruction } from '@nosana/kit';
import { judge } from '../../scan.mjs';
import { API, JOBS_PROGRAM, GATEWAYS, getJson, rpc, cidFromDigest, fetchFile, instructionAt, sameJson, sleep } from './lib.mjs';

const EMPTY_CID = 'QmNLei78zWmzUdbeRB3CiUfAizWUrbeeZh5K1rhAQKCh51';
const FIXTURES = [
  '4nfxSNr6NzMs8zHT6NpH5VGm8SednvF1CUPmkPh2CXZC', '5WFH9wnKuBV7LrwX3b52xPop8zYDQSTczpcGAL9mic6W',
  '2egD5B5qAXEHHHAkNQ7Ma8dxYwNF7P7n6Y7PJ8i2ASz2', 'B9NrG31ua1cV3S243N9ffjkng4KDbpTR6mijq8iuKaH9',
  'DsPNtJSG1FX4mBCtJxpVdyUNkj1E8svGjAShZ4Us3sau', 'CYr3r9e8GDq6WLC1teYBYUDb7iWuuHbibCZqjKZJUQVt',
  '2bXZMEP7XAvPPm2B9p428cgENuiSLtYCj5opUjnsAViz',
];
// 13 more from the scan, spread over verdicts, taken from the middle so they are neither newest nor oldest
const EXTRA = { EXIT_0: 2, BLANK: 2, LOST: 2, NONZERO: 2, FAILED: 2, NO_RESULT: 1, UNCLEAR: 2 };

const [scanFile, outFile = 'evidence/phase0/chain-and-bytes.json'] = process.argv.slice(2);
const rows = JSON.parse(readFileSync(scanFile, 'utf8')).rows;
const picks = [...FIXTURES];
for (const [v, n] of Object.entries(EXTRA)) {
  const pool = rows.filter((r) => r.verdict === v && !picks.includes(r.address));
  const mid = Math.floor(pool.length / 2);
  picks.push(...pool.slice(mid, mid + n).map((r) => r.address));
}

const out = [];
for (const address of picks) {
  const rec = { address };
  try {
    const job = await getJson(`${API}/jobs/${address}`);
    const events = await getJson(`${API}/jobs/${address}/events`);
    rec.verdictFromIndex = judge(job);
    rec.indexSays = { state: job.state, status: job.jobStatus, ipfsResult: job.ipfsResult, node: job.node };
    rec.events = events.map((e) => e.type);
    const fin = events.filter((e) => e.type === 'Finish' || e.type === 'Complete').at(-1)
      ?? events.filter((e) => e.type === 'End').at(-1);
    if (!fin) throw new Error('no finish/complete/end event');
    const tx = await rpc('getTransaction', [fin.signature, { encoding: 'json', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }]);
    if (!tx) throw new Error(`RPC has no transaction ${fin.signature}`);
    const ix = instructionAt(tx, fin.instructionIndex);
    if (ix?.programAddress !== JOBS_PROGRAM) throw new Error(`instruction ${fin.instructionIndex} is not the jobs program`);
    const dec = decodeJobsInstruction(ix);
    rec.finishTx = { signature: fin.signature, slot: tx.slot, blockTime: tx.blockTime, instruction: dec?.name, failed: tx.meta?.err ?? null };
    rec.onChainJobAccount = dec?.accounts?.job ?? null;
    rec.jobAccountMatches = rec.onChainJobAccount === address;
    const raw = dec?.data?.ipfsResult;
    rec.chainCid = raw ? cidFromDigest(Uint8Array.from(raw)) : null;
    rec.chainResultEmpty = rec.chainCid === EMPTY_CID || rec.chainCid === null;
    rec.cidMatchesIndex = rec.chainResultEmpty ? job.ipfsResult === null : rec.chainCid === job.ipfsResult;
    const acct = await rpc('getAccountInfo', [address, { encoding: 'base64', commitment: 'confirmed' }]);
    rec.jobAccountOpenNow = acct.value !== null;
    if (!rec.chainResultEmpty) {
      const file = await fetchFile(rec.chainCid);
      rec.bytes = { gateway: fetchFile.lastGateway, fetched: file.ok, why: file.why, blocks: file.blocks, hashMatches: file.allMatch };
      if (file.ok && file.allMatch) {
        rec.bytes.size = file.data.length;
        try { rec.bytes.jsonEqualsIndex = sameJson(JSON.parse(Buffer.from(file.data).toString('utf8')), job.jobResult); }
        catch (e) { rec.bytes.jsonEqualsIndex = `parse error: ${e.message}`; }
      }
    }
  } catch (err) {
    rec.error = err.message;
  }
  out.push(rec);
  console.log(`${address.slice(0, 8)} ${String(rec.verdictFromIndex).padEnd(9)} ${rec.finishTx?.instruction ?? '-'} cid=${rec.cidMatchesIndex} bytes=${rec.bytes?.hashMatches ?? '-'} json=${rec.bytes?.jsonEqualsIndex ?? '-'} open=${rec.jobAccountOpenNow} ${rec.error ?? ''}`);
  await sleep(300);
}
writeFileSync(outFile, JSON.stringify({ takenAt: new Date().toISOString(), rpc: 'public mainnet-beta', gateways: GATEWAYS, jobs: out }, null, 1));
console.log(`\nSaved ${outFile}`);
