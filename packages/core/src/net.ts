// Every network read goes through here: a time limit, a size limit, a few polite retries,
// and errors that say whether the other side failed ("outage") or the request was wrong.

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface NetOptions {
  fetch?: FetchLike;
  timeoutMs?: number;
  maxBytes?: number;
  retries?: number;
  /** Cancels the request early (e.g. when another gateway already answered). */
  signal?: AbortSignal;
}

export class SourceError extends Error {
  constructor(message: string, readonly kind: 'outage' | 'not-found' | 'too-big' | 'bad-reply', readonly url: string) {
    super(message);
    this.name = 'SourceError';
  }
}

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const hostOf = (url: string) => {
  try { return new URL(url, (globalThis as { location?: { href: string } }).location?.href).host; } catch { return 'source'; }
};

export async function fetchBytes(url: string, init: RequestInit = {}, opts: NetOptions = {}): Promise<{ status: number; headers: Headers; body: Uint8Array }> {
  const doFetch = opts.fetch ?? ((u: string, i?: RequestInit) => globalThis.fetch(u, i));
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const maxBytes = opts.maxBytes ?? 4 * 1024 * 1024;
  const retries = opts.retries ?? 2;
  let last: SourceError | null = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (opts.signal?.aborted) throw new SourceError('cancelled', 'outage', url);
    if (attempt > 0) await sleep(500 * 2 ** (attempt - 1));
    let res: Response;
    try {
      const timeout = AbortSignal.timeout(timeoutMs);
      res = await doFetch(url, { ...init, signal: opts.signal ? AbortSignal.any([timeout, opts.signal]) : timeout });
    } catch (err) {
      last = new SourceError(`${hostOf(url)} did not answer (${(err as Error).name === 'TimeoutError' ? 'timed out' : 'network error'})`, 'outage', url);
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      last = new SourceError(`${hostOf(url)} answered HTTP ${res.status}`, 'outage', url);
      await res.body?.cancel().catch(() => {});
      continue;
    }
    const len = Number(res.headers.get('content-length') ?? '0');
    if (len > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new SourceError(`${hostOf(url)} sent more than ${maxBytes} bytes`, 'too-big', url);
    }
    const body = await readCapped(res, maxBytes, url);
    return { status: res.status, headers: res.headers, body };
  }
  throw last ?? new SourceError(`${hostOf(url)} failed`, 'outage', url);
}

async function readCapped(res: Response, maxBytes: number, url: string): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let r: ReadableStreamReadResult<Uint8Array>;
    try { r = await reader.read(); } catch { throw new SourceError(`${hostOf(url)} stopped mid-reply`, 'outage', url); }
    if (r.done) break;
    total += r.value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new SourceError(`${hostOf(url)} sent more than ${maxBytes} bytes`, 'too-big', url);
    }
    chunks.push(r.value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

export async function fetchJson(url: string, init: RequestInit = {}, opts: NetOptions = {}): Promise<unknown> {
  const r = await fetchBytes(url, init, opts);
  if (r.status === 404) throw new SourceError(`${hostOf(url)}: not found`, 'not-found', url);
  if (r.status < 200 || r.status >= 300) throw new SourceError(`${hostOf(url)} answered HTTP ${r.status}`, 'bad-reply', url);
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(r.body));
  } catch {
    throw new SourceError(`${hostOf(url)} sent something that is not JSON`, 'bad-reply', url);
  }
}
