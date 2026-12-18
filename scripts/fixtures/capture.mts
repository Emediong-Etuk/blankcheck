#!/usr/bin/env -S npx tsx
// Record real Nosana jobs as test fixtures: every HTTP exchange checkJob() makes, plus its report.
// Tests replay these offline, so a verdict can be re-derived with no network.
//   npx tsx scripts/fixtures/capture.mts <scan.json> <recheck-blank.json> [outDir=fixtures/jobs]
// Public data only (the same records anyone can read from Nosana, Solana and IPFS).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { checkJob } from '../../packages/core/src/index.ts';

const [scanFile, blankFile, outDir = 'fixtures/jobs'] = process.argv.slice(2);
if (!scanFile || !blankFile) { console.error('usage: capture.mts <scan.json> <recheck-blank.json> [outDir]'); process.exit(2); }
const rows: { address: string; verdict: string; deployer: string; finishedAt: number }[] = JSON.parse(readFileSync(scanFile, 'utf8')).rows;
const blank: { address: string; errors: string[] }[] = JSON.parse(readFileSync(blankFile, 'utf8')).jobs;

const NAMED = [
  '4nfxSNr6NzMs8zHT6NpH5VGm8SednvF1CUPmkPh2CXZC', '5WFH9wnKuBV7LrwX3b52xPop8zYDQSTczpcGAL9mic6W',
  '2egD5B5qAXEHHHAkNQ7Ma8dxYwNF7P7n6Y7PJ8i2ASz2', 'B9NrG31ua1cV3S243N9ffjkng4KDbpTR6mijq8iuKaH9',
  'DsPNtJSG1FX4mBCtJxpVdyUNkj1E8svGjAShZ4Us3sau', 'CYr3r9e8GDq6WLC1teYBYUDb7iWuuHbibCZqjKZJUQVt',
  '2bXZMEP7XAvPPm2B9p428cgENuiSLtYCj5opUjnsAViz', 'FsH34LW8H3tgTTrANrPrjGJkiQLiQ5ft8TFbpBWyaTen',
];
/** Spread picks evenly over the scan (so over days and deployers). */
function spread<T>(xs: T[], n: number): T[] {
  if (xs.length <= n) return xs;
  const step = xs.length / n;
  return Array.from({ length: n }, (_, i) => xs[Math.floor(i * step)]!);
}
const by = (v: string) => rows.filter((r) => r.verdict === v && !NAMED.includes(r.address));
const blankKind = (kind: RegExp | null) => blank.filter((b) => (kind ? b.errors.some((e) => kind.test(e)) : b.errors.length === 0)).map((b) => b.address);

const picks = new Set<string>(NAMED);
const add = (xs: string[]) => xs.forEach((a) => picks.add(a));
add(spread(by('EXIT_0'), 60).map((r) => r.address));
add(spread(blankKind(null), 25));
add(spread(blankKind(/^Results were not collected/), 10));
add(spread(blankKind(/^Failed to post results/), 10));
add(spread(blankKind(/^\{\}$/), 6));
add(spread(by('LOST'), 25).map((r) => r.address));
add(spread(by('NONZERO'), 30).map((r) => r.address));
add(spread(by('FAILED'), 20).map((r) => r.address));
add(spread(by('NO_RESULT'), 15).map((r) => r.address));
add(spread(by('UNCLEAR'), 15).map((r) => r.address));

mkdirSync(outDir, { recursive: true });
interface Exchange { method: string; url: string; body: string | null; status: number; contentType: string | null; text?: string; b64?: string }

let done = 0;
const list = [...picks];
console.log(`Capturing ${list.length} jobs into ${outDir}`);
for (const address of list) {
  const file = `${outDir}/${address}.json.gz`;
  if (existsSync(file)) { done++; continue; }
  const exchanges: Exchange[] = [];
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const res = await globalThis.fetch(url, init);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const ct = res.headers.get('content-type');
    let text: string | undefined;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* binary */ }
    const isRaw = /application\/vnd\.ipld\.raw/i.test(ct ?? '');
    exchanges.push({
      method: init?.method ?? 'GET', url, body: typeof init?.body === 'string' ? init.body : null, status: res.status, contentType: ct,
      ...(text !== undefined && !isRaw ? { text } : { b64: Buffer.from(bytes).toString('base64') }),
    });
    return new Response(bytes, { status: res.status, headers: res.headers });
  };
  try {
    const report = await checkJob(address, { fetch, now: () => Math.floor(Date.now() / 1000) });
    const scan = rows.find((r) => r.address === address);
    writeFileSync(file, gzipSync(JSON.stringify({
      address, capturedAt: new Date().toISOString(), scanVerdict: scan?.verdict ?? null, report, exchanges,
    })));
    done++;
    console.log(`${String(done).padStart(3)}/${list.length} ${address.slice(0, 8)} ${report.verdict.code} ${report.verdict.source} ${report.outages.join('; ')}`);
  } catch (e) {
    console.log(`  failed ${address}: ${(e as Error).message}`);
  }
  await new Promise((ok) => setTimeout(ok, 300));
}
