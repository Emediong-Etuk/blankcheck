# BlankCheck

**Live site:** https://blankcheck.emedionggregory12.workers.dev  
**Guided tour:** https://blankcheck.emedionggregory12.workers.dev/?tour=1

On Nosana, a GPU job can say "success" and have nothing behind it. BlankCheck shows what a job's public record really proves.

**Status:** being built. The checker, the command line and the website's Check and Network pages work today. Sealing, matching and the scanner come next. Not on npm yet.

## What runs where

- **In your browser** (on the website): reading Nosana's record, fetching the result file from public IPFS gateways, hashing its bytes against the CID, decoding the Solana transaction, and deciding the verdict. It is the same code as the command-line tool.
- **Through our relay:** Solana data. Solana's free endpoint refuses browsers, and our RPC provider's key must stay secret, so the site's `/api/rpc` forwards exactly two read-only requests (`getTransaction` and `getSignaturesForAddress`) to our provider and passes the answers back unchanged. It can't send anything else, and BlankCheck stores nothing it forwards.
- **What you trust:** for the Solana transaction, the relay and our RPC provider, as with any website that reads Solana. Every transaction is linked so you can open it on Solana Explorer. The result bytes don't rely on us: they are hashed against the CID. The **command-line tool talks to Solana directly**, with no relay.

## Check a job from source

Needs Node 20 or newer and git. No wallet, no key.

```bash
git clone https://github.com/Emediong-Etuk/blankcheck.git
cd blankcheck
npm install
npm run build
node packages/cli/dist/cli.js 4nfxSNr6NzMs8zHT6NpH5VGm8SednvF1CUPmkPh2CXZC
```

You can paste a job address or an explorer link. The checker reads the job's finishing transaction on Solana, rebuilds the result's CID (its fingerprint) from it, fetches the result from IPFS, and checks that the bytes match. Each answer says whether it was **checked against Solana and IPFS** or comes **from Nosana's index only**.

```bash
node packages/cli/dist/cli.js gate <job>               # exit 0 = clean, 1 = not clean, 2 = can't tell
node packages/cli/dist/cli.js gate <job> --wait 30m    # wait for the job to finish first
node packages/cli/dist/cli.js gate <job> --allow-killed  # for services meant to run until their time limit
node packages/cli/dist/cli.js <job> --json
node packages/cli/dist/cli.js mcp                      # read-only MCP server with one tool, check_job
```

A blank result is not a sign of wrongdoing. Private jobs publish a blank result by design. BlankCheck says what the public record shows, never whether the work was right.

## Tests

```bash
npm test             # offline: unit, property, failure and 200+ real recorded jobs
npm run test:live    # against Nosana mainnet, Solana and IPFS
```

## The scans

`scan.mjs` reads the newest completed jobs from Nosana's public API. No install, no wallet, no key.

```bash
node scan.mjs 1000                                   # newest 1,000
node scan.mjs scan-2026-12-17T22-28-01-009Z.json     # my exact numbers from 17 December 2026
```

What we've checked so far, with every command and its saved output: [`evidence/phase0.md`](evidence/phase0.md).
