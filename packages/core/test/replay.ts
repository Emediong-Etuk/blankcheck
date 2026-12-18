// Replays recorded HTTP exchanges (fixtures/jobs/*.json.gz) as a fetch function.
// Requests that were never recorded fail like a network error, so nothing reaches the network.
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import type { CheckReport } from '../src/check.js';

export const FIXTURE_DIR = fileURLToPath(new URL('../../../fixtures/jobs/', import.meta.url));

export interface Exchange { method: string; url: string; body: string | null; status: number; contentType: string | null; text?: string; b64?: string }
export interface Fixture { address: string; capturedAt: string; scanVerdict: string | null; report: CheckReport; exchanges: Exchange[] }

export function loadFixtures(): Fixture[] {
  return readdirSync(FIXTURE_DIR).filter((f) => f.endsWith('.json.gz')).sort()
    .map((f) => JSON.parse(gunzipSync(readFileSync(FIXTURE_DIR + f)).toString('utf8')) as Fixture);
}

export const bodyOf = (x: Exchange): Uint8Array => (x.b64 !== undefined ? new Uint8Array(Buffer.from(x.b64, 'base64')) : new TextEncoder().encode(x.text ?? ''));

/** RPC bodies carry an id; match on method and params only. */
const key = (method: string, url: string, body: string | null) => {
  let b = body ?? '';
  try { const j = JSON.parse(b); b = JSON.stringify([j.method, j.params]); } catch { /* not JSON */ }
  return `${method} ${url} ${b}`;
};

export type Tamper = (x: Exchange, url: string) => Response | Exchange | 'drop' | undefined | Promise<Response | Exchange | 'drop' | undefined>;

export function replayFetch(fx: Fixture, tamper?: Tamper, log?: string[]) {
  const map = new Map(fx.exchanges.map((x) => [key(x.method, x.url, x.body), x]));
  return async (url: string, init?: RequestInit): Promise<Response> => {
    const k = key(init?.method ?? 'GET', url, typeof init?.body === 'string' ? init.body : null);
    log?.push(url);
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    let x: Exchange | undefined = map.get(k);
    if (!x && tamper) {
      // Let a tamper answer requests that were never recorded (e.g. a gateway that lost the race).
      const t = await tamper({ method: init?.method ?? 'GET', url, body: null, status: 0, contentType: null }, url);
      if (t instanceof Response) return t;
      if (t === 'drop') throw new TypeError('fetch failed');
    }
    if (!x) throw new TypeError(`fetch failed (not recorded): ${url}`);
    if (tamper) {
      const t = await tamper(x, url);
      if (t === 'drop') throw new TypeError('fetch failed');
      if (t instanceof Response) return t;
      if (t) x = t;
    }
    const headers = new Headers(x.contentType ? { 'content-type': x.contentType } : {});
    return new Response(x.status === 204 ? null : (bodyOf(x) as unknown as BodyInit), { status: x.status, headers });
  };
}
