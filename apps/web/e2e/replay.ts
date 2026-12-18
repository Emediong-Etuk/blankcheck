// Serve every outside request from the saved fixtures. Unrecorded requests fail like a network error.
import type { Page, Route } from '@playwright/test';
import { readFileSync } from 'node:fs';

/** The same Content Security Policy the host serves, from public/_headers. */
/** Every header the host sends on pages, read from public/_headers (the "/*" block). */
export const PAGE_HEADERS: Record<string, string> = (() => {
  const text = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
  const block = text.split(/\r?\n(?=\S)/).find((b) => b.startsWith('/*'))!;
  const out: Record<string, string> = {};
  for (const line of block.split(/\r?\n/).slice(1)) {
    const m = /^\s+([\w-]+):\s*(.+)$/.exec(line);
    if (m) out[m[1]!.toLowerCase()] = m[2]!.trim();
  }
  // Dropped here only: the test server is plain http on 127.0.0.1 (the host is https).
  out['content-security-policy'] = out['content-security-policy']!.replace(/;\s*upgrade-insecure-requests/, '');
  delete out['strict-transport-security'];
  return out;
})();
export const CSP = PAGE_HEADERS['content-security-policy']!;
import { bodyOf, loadFixtures, type Exchange, type Fixture } from '../../../packages/core/test/replay.js';

export const fixtures: Fixture[] = loadFixtures();
export const byAddress = new Map(fixtures.map((f) => [f.address, f]));
const PUBLIC_RPC = 'https://api.mainnet-beta.solana.com';

const key = (method: string, url: string, body: string | null) => {
  let b = body ?? '';
  try { const j = JSON.parse(b); b = JSON.stringify([j.method, j.params]); } catch { /* not JSON */ }
  return `${method} ${url} ${b}`;
};
const all = new Map<string, Exchange>();
for (const f of fixtures) for (const x of f.exchanges) all.set(key(x.method, x.url, x.body), x);

export interface ReplayOptions {
  /** Hosts (or 'rpc') to fail as if down. */
  down?: string[];
  /** Replace a reply. Return undefined to keep the recorded one. */
  override?: (url: string) => { status: number; body: string; contentType?: string } | undefined;
  /** Unrecorded requests: 'fail' like a network error (default), or 'hang' like a slow gateway the page later cancels. */
  unrecorded?: 'fail' | 'hang';
}

export async function replay(page: Page, opts: ReplayOptions = {}) {
  const hosts = new Set<string>();
  page.on('console', (m) => { if (/Content.Security.Policy|Refused to/i.test(m.text())) cspErrors.push(m.text()); });
  await page.route('**/*', async (route: Route) => {
    const req = route.request();
    const u = new URL(req.url());
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (local && u.pathname !== '/api/rpc') {
      if (req.resourceType() !== 'document') return route.continue();
      const r = await route.fetch();
      return route.fulfill({ response: r, headers: { ...r.headers(), ...PAGE_HEADERS } });
    }
    hosts.add(local ? 'rpc' : u.host);
    if (opts.down?.includes(local ? 'rpc' : u.host)) return route.abort('failed');
    const o = opts.override?.(req.url());
    if (o) return route.fulfill({ status: o.status, body: o.body, contentType: o.contentType ?? 'application/json' });
    const url = local ? PUBLIC_RPC : req.url();
    const x = all.get(key(req.method(), url, req.postData()));
    if (!x) return opts.unrecorded === 'hang' ? undefined : route.abort('failed');
    return route.fulfill({
      status: x.status,
      body: Buffer.from(bodyOf(x)),
      headers: { 'access-control-allow-origin': '*', ...(x.contentType ? { 'content-type': x.contentType } : {}) },
    });
  });
  return hosts;
}

/** Any policy violation seen by any page in this worker. Tests assert it stays empty. */
export const cspErrors: string[] = [];

export const EXAMPLES = {
  clean: '2bXZMEP7XAvPPm2B9p428cgENuiSLtYCj5opUjnsAViz',
  blank: '4nfxSNr6NzMs8zHT6NpH5VGm8SednvF1CUPmkPh2CXZC',
  lost: '5WFH9wnKuBV7LrwX3b52xPop8zYDQSTczpcGAL9mic6W',
};
