// The site's only server code: a same-origin pass-through to our Solana RPC.
// It exists because Solana's public endpoint refuses browsers, and the RPC key must stay secret.
// It forwards exactly the two read-only calls the checker makes, rebuilt from validated fields,
// to one fixed upstream. It never takes a URL from the request (no SSRF), and caps size and time.

export const ALLOWED_METHODS = ['getTransaction', 'getSignaturesForAddress'] as const;
export const MAX_BODY = 2048;
export const MAX_REPLY = 2 * 1024 * 1024;
export const TIMEOUT_MS = 10_000;

const B58 = /^[1-9A-HJ-NP-Za-km-z]+$/;
const COMMITMENTS = new Set(['confirmed', 'finalized']);

const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra },
  });

const reject = (status: number, message: string) => json(status, { jsonrpc: '2.0', id: null, error: { code: -32600, message } });

/** Validate one JSON-RPC call and return a clean copy, or a reason it is refused. */
export function cleanCall(body: unknown): { ok: true; call: { jsonrpc: '2.0'; id: number; method: string; params: unknown[] } } | { ok: false; why: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, why: 'One call per request.' };
  const b = body as Record<string, unknown>;
  if (!ALLOWED_METHODS.includes(b.method as (typeof ALLOWED_METHODS)[number])) return { ok: false, why: 'Method not allowed.' };
  if (!Array.isArray(b.params) || b.params.length < 1 || b.params.length > 2) return { ok: false, why: 'Bad params.' };
  const [key, cfg = {}] = b.params as [unknown, unknown];
  if (typeof key !== 'string' || !B58.test(key)) return { ok: false, why: 'Bad address or signature.' };
  if (typeof cfg !== 'object' || cfg === null || Array.isArray(cfg)) return { ok: false, why: 'Bad config.' };
  const c = cfg as Record<string, unknown>;
  const commitment = typeof c.commitment === 'string' && COMMITMENTS.has(c.commitment) ? c.commitment : 'confirmed';
  const id = typeof b.id === 'number' && Number.isSafeInteger(b.id) ? b.id : 1;

  if (b.method === 'getTransaction') {
    if (key.length < 80 || key.length > 90) return { ok: false, why: 'Bad signature.' };
    return { ok: true, call: { jsonrpc: '2.0', id, method: 'getTransaction', params: [key, { encoding: 'json', maxSupportedTransactionVersion: 0, commitment }] } };
  }
  if (key.length < 32 || key.length > 44) return { ok: false, why: 'Bad address.' };
  const limit = typeof c.limit === 'number' && Number.isInteger(c.limit) ? Math.min(Math.max(c.limit, 1), 25) : 15;
  return { ok: true, call: { jsonrpc: '2.0', id, method: 'getSignaturesForAddress', params: [key, { limit, commitment }] } };
}

export async function handleRpc(req: Request, upstream: string, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > MAX_BODY) return reject(413, 'Request too big.');
  const text = await req.text();
  if (text.length > MAX_BODY) return reject(413, 'Request too big.');
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return reject(400, 'Not JSON.'); }
  const c = cleanCall(parsed);
  if (!c.ok) return reject(400, c.why);

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const up = await fetchImpl(upstream, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(c.call),
      signal: ctl.signal,
      // Cloudflare's runtime has no redirect: 'error'; take redirects manually and refuse them.
      redirect: 'manual',
    });
    if (up.status >= 300 && up.status < 400) return reject(502, 'Solana RPC tried to redirect; refused.');
    if (!up.ok) return reject(up.status === 429 ? 429 : 502, `Solana RPC answered ${up.status}.`);
    const reader = up.body?.getReader();
    if (!reader) return reject(502, 'Empty reply.');
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_REPLY) { await reader.cancel(); return reject(502, 'Reply too big.'); }
      parts.push(value);
    }
    const body = new Uint8Array(size);
    let at = 0;
    for (const p of parts) { body.set(p, at); at += p.byteLength; }
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
  } catch {
    // Never echo the upstream URL: it holds the key.
    return reject(504, 'Solana RPC did not answer in time.');
  } finally {
    clearTimeout(timer);
  }
}
