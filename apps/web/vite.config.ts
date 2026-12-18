import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { handleRpc } from './server/rpc-proxy.js';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// In development, serve /api/rpc with the same code the host runs, from Node (no browser Origin).
function devRpc(): Plugin {
  return {
    name: 'blankcheck-dev-rpc',
    configureServer(server) {
      server.middlewares.use('/api/rpc', async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const request = new Request('http://localhost/api/rpc', { method: req.method ?? 'GET', ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) });
        const r = await handleRpc(request, process.env.SOLANA_RPC_URL ?? 'https://api.mainnet-beta.solana.com');
        res.statusCode = r.status;
        r.headers.forEach((v, k) => res.setHeader(k, v));
        res.end(Buffer.from(await r.arrayBuffer()));
      });
    },
  };
}

export default defineConfig({
  root: here('.'),
  resolve: { alias: { '@blankcheck/core': here('../../packages/core/src/index.ts') } },
  plugins: [devRpc()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    // Never inline assets as data: URLs: the CSP allows fonts and images from 'self' only.
    assetsInlineLimit: 0,
    rollupOptions: { input: { main: here('index.html'), network: here('network/index.html') } },
  },
  preview: { port: 4173, strictPort: true },
});
