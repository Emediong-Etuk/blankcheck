# Security

BlankCheck reads public records and says what they show. It never holds anyone's keys or funds. This page lists each threat, how it is handled, and the test that proves it. **Nothing here has been audited by an outside person.**

To report a problem, open a GitHub issue. For anything sensitive, open an issue that says only that you have something sensitive to report, and we'll arrange a private channel.

## What is built so far

The checker (`packages/core`), the CLI and MCP tool (`packages/cli`), and the website's Check and Network pages (`apps/web`). **Seal, Match and the scanner are not built yet**, so their threats (forged, copied, replayed or conflicting receipts; guessing private results from a commitment; leaked salts and reveal files) are listed at the end and will get tests when that code exists.

## Threats, defences and tests

| Threat | Defence | Test |
|---|---|---|
| **A gateway returns wrong or changed bytes** | Every raw block is hashed and compared with its CID before it is used. Files from the file gateway are rebuilt into the exact IPFS block and hashed. A mismatch is `MISMATCH`, never a pass | `failure.test.ts`: wrong bytes, forged file JSON, one lying gateway among honest ones; `ipfs.test.ts`: one changed byte in one child block |
| **Nosana's API lies** (wrong CID, another job's transaction, made-up status) | The verdict comes from the Solana transaction and the IPFS bytes. The index is only a hint, and an answer from the index alone is labelled and can't pass the gate (gate 2) | `failure.test.ts`: index lying about the CID, index pointing at another job's transaction, Solana down; `property.test.ts`: gate 0 only for chain+ipfs with bytes checked |
| **A transaction that isn't this job's outcome** | It must have succeeded, call the jobs program, and name this job as account 0, with the right instruction and data length | `failure.test.ts`: failed transaction, another job's transaction; `fixtures.test.ts`: our decoder agrees with `@nosana/kit` on every recorded transaction |
| **Malicious content in job records** (script tags, terminal escapes, bidi and invisible characters, huge files, deep nesting) | Status is judged on the raw text, so hidden characters can't fake "success". Text is cleaned (NFC; escapes, control, bidi and invisible characters stripped; capped at 300 characters). The website builds every element with `textContent`, never HTML. Downloads are capped at 4 MiB a reply, 512 blocks, 16 MiB in total and depth 12 | `judge.test.ts`: status with an escape sequence is not success; `cli.test.ts`: hostile text neutralised in the terminal; `e2e/check.spec.ts`: a script and an `onerror` image in a record do not run; `ipfs.test.ts`: too many blocks refused; `failure.test.ts`: oversized replies |
| **Prompt injection into AI agents** | The MCP tool returns structured fields only. Error texts are cleaned, capped at 160 characters and clearly labelled `untrustedErrorTexts`. Logs are never passed on | `cli.test.ts`: agent view carries no logs; MCP tool tested through an in-memory transport |
| **SSRF through the site's proxy** | `/api/rpc` forwards to one fixed upstream set by the host. The request never supplies a URL. Only `getTransaction` and `getSignaturesForAddress` are allowed. The call is rebuilt from validated fields (base58 key of the right length, limit capped at 25). Bodies over 2 KB, batches and other methods are refused. Replies over 2 MiB and calls over 10 s are cut off. Redirects are refused | `apps/web/test/rpc-proxy.test.ts`, including a redirect that is refused |
| **Our relay or RPC provider returning false Solana data** | Not fully defended on the website, and we say so: the browser can't verify Solana's signatures by itself, so it trusts the transaction data the relay passes back. The relay is a fixed pass-through with no logic to alter answers. Every transaction is linked to Solana Explorer for an independent look, and the result bytes are still hashed against the CID. The CLI avoids the relay by talking to Solana directly | Stated on the site ("What runs in your browser, and what our relay does") and in the README; `e2e/review.spec.ts` checks the wording |
| **The RPC key leaking** | The key lives only in the host's secret store (`SOLANA_RPC_URL`). The browser never sees it, and error replies never echo the upstream URL | `rpc-proxy.test.ts`: the upstream URL is absent from every error reply |
| **CIDs or links that point somewhere unexpected** | The site only fetches from a fixed list of hosts, enforced by the Content Security Policy (`connect-src`). Links out are built from validated addresses and CIDs with `encodeURIComponent`, and open with `noopener noreferrer` | `e2e/check.spec.ts`: every host the page contacts is on the allowed list |
| **Clickjacking, injected scripts, leaky referrers** | Strict CSP on every page (`default-src 'none'`, `script-src 'self'`, no inline script or style, `frame-ancestors 'none'`, `base-uri 'none'`), plus `nosniff`, `Referrer-Policy: no-referrer` and HSTS. (No COOP: the site has no windows or popups to protect, and Safari warns about COOP without COEP.) Set in `apps/web/public/_headers`, served by the Cloudflare Worker (`wrangler.jsonc`, `apps/web/worker/index.ts`) | Checked in the built site; the e2e tests run against the built pages |
| **Keys asked for on the website** | The website never asks for a private key, seed phrase, API key or wallet. It has no form that sends data anywhere | By design; no such field exists |
| **Secrets in git** | `.env`, `.env.*` (except `.env.example`), `*.key`, `*.pem`, wallet and Arweave key files and `*.reveal.json` are git-ignored. `.env.example` has no values | `.gitignore` |
| **A bad dependency** | Exact pinned versions and a committed lockfile. `npm ci` and `npm audit --omit=dev --audit-level=high` run in CI on every push. The website's script ships with only our own code and the checker | `.github/workflows/test.yml` |
| **Naming or shaming** | Verdicts say what the record shows, never "fake" or "fraud". The Network page never names or ranks hosts or deployers | `e2e/network.spec.ts`: no deployer or host address from the scan appears on the page |

## Rate limits and abuse

Anyone can call `/api/rpc` directly, just as anyone can call a public Solana RPC. It allows only two cheap read calls, rebuilt and capped. If abuse appears, the host's free rate-limiting rules can be added in front of it.

## Not built yet: threats to handle with Seal and Match

- Forged receipts (wrong signer, edited field), copies pointing at another job, replayed and conflicting receipts, future timestamps, oversized receipts.
- Guessing private results from a commitment: the commitment will use a random salt of at least 256 bits that is kept only in the owner's reveal file.
- Leaks of API keys, salts or reveal files through logs, errors, crash reports or git. Match must prove in a test, by recording all network traffic, that the reveal file never leaves the browser.
- Publishing the npm package with provenance.
