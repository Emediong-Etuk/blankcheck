import { describe, expect, it } from 'vitest';
import { handleRpc, MAX_REPLY } from '../server/rpc-proxy.js';

const UP = 'https://rpc.example/?api-key=SECRET-KEY';
const SIG = '5'.repeat(88);
const JOB = '2bXZMEP7XAvPPm2B9p428cgENuiSLtYCj5opUjnsAViz';
const post = (body: unknown, extra: RequestInit = {}) =>
  new Request('https://site.example/api/rpc', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), ...extra });

function spy(reply: () => Response | Promise<Response> = () => new Response('{"jsonrpc":"2.0","id":1,"result":null}')) {
  const calls: { url: string; body: unknown }[] = [];
  const f = (async (url: string, init: RequestInit) => { calls.push({ url, body: JSON.parse(String(init.body)) }); return reply(); }) as unknown as typeof fetch;
  return { f, calls };
}

describe('RPC proxy', () => {
  it('forwards getTransaction rebuilt from validated fields only', async () => {
    const s = spy();
    const r = await handleRpc(post({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [SIG, { encoding: 'jsonParsed', commitment: 'processed', extra: 'x' }] }), UP, s.f);
    expect(r.status).toBe(200);
    expect(s.calls[0]!.url).toBe(UP);
    expect(s.calls[0]!.body).toEqual({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [SIG, { encoding: 'json', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }] });
  });
  it('caps getSignaturesForAddress limit', async () => {
    const s = spy();
    await handleRpc(post({ id: 2, method: 'getSignaturesForAddress', params: [JOB, { limit: 1000 }] }), UP, s.f);
    expect((s.calls[0]!.body as { params: [string, { limit: number }] }).params[1].limit).toBe(25);
  });
  it.each([
    ['other methods', { method: 'sendTransaction', params: [SIG] }],
    ['getAccountInfo', { method: 'getAccountInfo', params: [JOB] }],
    ['batches', [{ method: 'getTransaction', params: [SIG] }]],
    ['a URL as the key', { method: 'getSignaturesForAddress', params: ['http://169.254.169.254/'] }],
    ['a short signature', { method: 'getTransaction', params: [JOB] }],
    ['config that is not an object', { method: 'getTransaction', params: [SIG, 'x'] }],
    ['not JSON', '{nope'],
  ])('refuses %s without calling upstream', async (_n, body) => {
    const s = spy();
    const r = await handleRpc(post(body), UP, s.f);
    expect(r.status).toBe(400);
    expect(s.calls).toHaveLength(0);
  });
  it('refuses GET and oversized bodies', async () => {
    const s = spy();
    expect((await handleRpc(new Request('https://site.example/api/rpc'), UP, s.f)).status).toBe(405);
    expect((await handleRpc(post('x'.repeat(5000)), UP, s.f)).status).toBe(413);
    expect(s.calls).toHaveLength(0);
  });
  it('cuts off an oversized reply', async () => {
    const s = spy(() => new Response(new Uint8Array(MAX_REPLY + 10)));
    expect((await handleRpc(post({ method: 'getTransaction', params: [SIG] }), UP, s.f)).status).toBe(502);
  });
  it('never leaks the upstream URL or key in an error', async () => {
    const s = spy(() => { throw new Error(`connect failed ${UP}`); });
    const r = await handleRpc(post({ method: 'getTransaction', params: [SIG] }), UP, s.f);
    expect(r.status).toBe(504);
    expect(await r.text()).not.toContain('SECRET');
    const s2 = spy(() => new Response('denied', { status: 401 }));
    const r2 = await handleRpc(post({ method: 'getTransaction', params: [SIG] }), UP, s2.f);
    expect(await r2.text()).not.toContain('SECRET');
  });
  it('refuses to follow a redirect from upstream', async () => {
    const s = spy(() => new Response('', { status: 302, headers: { location: 'http://169.254.169.254/' } }));
    const r = await handleRpc(post({ method: 'getTransaction', params: [SIG] }), UP, s.f);
    expect(r.status).toBe(502);
    expect(s.calls).toHaveLength(1);
  });
  it('passes on 429 so the checker can back off', async () => {
    const s = spy(() => new Response('', { status: 429 }));
    expect((await handleRpc(post({ method: 'getTransaction', params: [SIG] }), UP, s.f)).status).toBe(429);
  });
});
