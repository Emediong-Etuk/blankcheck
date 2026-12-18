// Cloudflare Pages Function at /api/rpc. SOLANA_RPC_URL is a secret set on the host, never in the browser.
import { handleRpc } from '../../server/rpc-proxy';

interface Env { SOLANA_RPC_URL?: string }

export const onRequestPost = ({ request, env }: { request: Request; env: Env }) =>
  handleRpc(request, env.SOLANA_RPC_URL ?? 'https://api.mainnet-beta.solana.com');

export const onRequest = () => new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
