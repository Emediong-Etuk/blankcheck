// Cloudflare Worker: serves the built site from static assets, and /api/rpc from the proxy.
// SOLANA_RPC_URL is a secret set on the Worker, never sent to the browser.
import { handleRpc } from '../server/rpc-proxy';

interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
  SOLANA_RPC_URL?: string;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/api/rpc') return handleRpc(req, env.SOLANA_RPC_URL ?? 'https://api.mainnet-beta.solana.com');
    return env.ASSETS.fetch(req);
  },
};
