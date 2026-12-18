# Phase 0: proving the risky parts first

Started 18 December 2026. Every number here comes from a command in this repo, with its saved output linked.

| # | Check | Result |
|---|---|---|
| 1 | Re-run the first scan, scan 10,000+ jobs | **Works.** 10,000 jobs over 12–18 Dec, split by day (see the review section) |
| 2 | Decode 20 finish transactions, check the bytes | **Works with a change** (gateway choice) |
| 3 | Finish-to-close time for 50 jobs | **Works** |
| 4 | CORS and rate limits | **Works with a change** (Solana RPC blocks browsers; our own key or a proxy, not Ironforge's) |
| 5 | Private job, read full result with API key | **Waiting** for Nosana credits |
| 6 | Who is the deployer when paying with credits | **Answered for the deployment manager** (a Nosana-held vault, whoever pays); the CLI route waits for credits |
| 7 | Test receipt on Arweave | **Waiting** for the owner's yes (dry run works) |
| 8 | Scanner credit use per day | **Works** on paper; confirm with the first real run |

## What changed since the build prompt was written (17 Dec)

1. `@nosana/kit` and `@nosana/api` are now **3.2.4** (the prompt cites 3.2.1 and 3.2.0). The facts the prompt relies on still hold: the empty-result CID check is in `JobsProgram.js` line 94, and the owner routes are still in the deployment-manager schema. `@nosana/node` is still 1.1.114, and `deliverResult()` (line 440, `blankResult` at 443), `pinResult()` (467, the error message at 475) and the `exit` handler (200) are where the prompt says.
2. **Turbo's free tier now has a lifetime cap.** `https://upload.ardrive.io/info` returns `"freeUploadLimitBytes":107520` and `"freeTier":{"lifetimeBytes":10485760,"ipBytes":10485760,"maxItemBytes":107520}`. Each item can be up to 105 KiB, but each key, and each IP address, gets 10 MiB in total. That is about 97 full-size snapshots per key. The scanner must keep snapshots small and only add new jobs.
3. **Nosana's own IPFS gateway can't be byte-checked.** `nosana.mypinata.cloud` ignores `?format=raw` and returns decoded JSON. `ipfs.io`, `dweb.link` and `w3s.link` redirect to `trustless-gateway.link`, which returned 525/526 errors on 18 Dec. `gateway.pinata.cloud` and `ipfs.filebase.io` return true raw blocks with CORS.
4. **The public Solana RPC refuses browser requests.** `api.mainnet-beta.solana.com` returns 200 without an `Origin` header and 403 with one. The community RPC key that `@nosana/kit` ships with (Ironforge) allows `*`.
5. **The LOST rule in `scan.mjs` is broader than it needs to be.** It matches `/failed to publish/i`. The host also logs `Failed to publish the job API` (runJob.js line 208), a different feature. The real stub text is `Failed to publish the job result: …`, built by `outcomeOnlyResult()` in `host/contract.js`. The core `judge()` will match the full phrase.
6. **Nosana's index trims results.** For jobs with operations, the IPFS file has `logs` and `diagnostics` that the index leaves out. Exit codes and statuses were the same in all 20 jobs checked, but the two sources are not the same bytes. That is why the "From Nosana's index only" label matters.
7. **Almost every job is paid with credits.** In 500 recent jobs, 486 had payer `crd2WxZ2UxFDhtitCpzVWNUxqu3rVjgzMwF8At9xePo` (Nosana credits) and only 14 were paid by the deployer's own wallet. See item 6: this decides who can make a "deployer-signed" seal.

Live counters move, as expected: `/api/jobs/outcomes?hours=24` returned `{"finished":1959,"failed":55}` and `/api/jobs/stats/timestamps?period=all` returned `"total":4348736` on 18 Dec.

## 1. Scans

**First scan, re-checked.** `sha256sum scan-2026-12-17T22-28-01-009Z.json` gives `4d13c2ae9cea65c5ec27260f1e92a0e6aaa439e9c2fe7ebaa1b67fecef63235d`, which matches. `node scan.mjs scan-2026-12-17T22-28-01-009Z.json` prints every figure in the prompt: 958 of 1,000 marked success, 269 (28.1%) without a clean exit, 136 blank, 112 lost, 21 non-zero, 248 of 958 with nothing behind them, 144 of 177 (81.4%) without the biggest account, 42 of 75 (56%) without the two biggest, and 3 of the 18 other accounts with a success had one with a clean exit.

**Day 1 of 10,000:** `node scan.mjs 10000` →
[`scans/scan-2026-12-18T12-05-34-240Z.json`](scans/scan-2026-12-18T12-05-34-240Z.json) (sha256 `1ac08d31af0d9c0be9e2e6a740bc929ea39133038835b0a3ac45914fd0bbf28e`), printed output in [`scans/scan-10k-day1.txt`](scans/scan-10k-day1.txt). Jobs finished 2026-12-12 14:10 to 2026-12-18 12:00 UTC.

| | First 1,000 (17 Dec) | 10,000 (18 Dec) |
|---|---|---|
| Marked success | 958 | 9,696 |
| Success without a clean exit | 269 (28.1%) | 2,303 (23.8%) |
| Blank / lost / non-zero | 136 / 112 / 21 | 825 / 1,069 / 409 |
| Nothing behind it, all jobs | 248 of 958 (25.9%) | 1,894 of 9,696 (19.5%) |
| … without the biggest account | 144 of 177 (81.4%) | 899 of 1,434 (62.7%) |
| … without the two biggest | 42 of 75 (56%) | 857 of 1,117 (76.7%) |
| Distinct deployers; biggest share | 21; 78.2% | 51; 83.2% |
| Other accounts with a success; with a clean exit | 18; 3 | 49; 6 |
| Can't tell | 0 | 59 |

The 59 "Can't tell" jobs are indexed as completed, but their result status is `running` (48), `stopped` (7) or missing (4). Failing closed is correct for them.

**By day:** see the review section below. Each 10,000-job scan uses 200 of the API's 3,000 calls a day.

## 2. Chain and bytes for 20 jobs

`node scripts/phase0/chain-and-bytes.mjs evidence/scans/scan-2026-12-18T12-05-34-240Z.json` → [`phase0/chain-and-bytes.json`](phase0/chain-and-bytes.json), [`.txt`](phase0/chain-and-bytes.txt)

The 7 fixture jobs from the prompt, plus 13 from the middle of the scan: 3 EXIT_0, 3 BLANK, 3 LOST, 4 NONZERO, 3 FAILED, 2 NO_RESULT, 2 UNCLEAR.

For each one: read the event list, fetch the `Finish` or `Complete` transaction (or `End` if there is neither) from Solana, decode it with `@nosana/kit`'s `decodeJobsInstruction`, rebuild the CIDv0 from the 32-byte `ipfsResult`, fetch the raw block and hash it.

- 20 of 20 transactions decoded, and each instruction's `job` account was the job itself.
- 20 of 20 CIDs from the chain equal Nosana's index. The 2 NO_RESULT jobs have only `End`, no result on chain, and the index says `null`.
- 18 of 18 results hash to their CID, all served by `gateway.pinata.cloud`.
- 11 of 18 IPFS files equal the index exactly. The other 7 (every EXIT_0 and NONZERO job) differ only in `opStates[].logs` and `diagnostics`; `judge()` gives the same verdict on either.
- Two ways a job finishes: `Finish` (result in the same step) or `End` and then `Complete` (result added later). NO_RESULT is `End` with no `Complete`.
- 18 accounts were already closed; the 2 NO_RESULT accounts are still open.

**Change:** the first run used `nosana.mypinata.cloud`, and 0 of 18 matched because it returns JSON, not the raw block. The checker now requires `content-type: application/vnd.ipld.raw` and tries `gateway.pinata.cloud`, then `ipfs.filebase.io`, then `trustless-gateway.link`.

**Gap:** the biggest result was 150,148 bytes, in one block. A result over 256 KiB, split across blocks, still has to be found and tested. The code follows links and hashes every block, but it hasn't met a real one yet.

## 3. Finish to account closing, 50 jobs

`node scripts/phase0/close-timing.mjs evidence/scans/scan-2026-12-18T12-05-34-240Z.json` → [`phase0/close-timing.json`](phase0/close-timing.json)

50 jobs that finished at least 6 hours before the scan, spread evenly across it. All 50 were closed (`CleanAdmin` event). **Median 64.7 minutes, range 60.3 to 64.8.** For 10 of them, Solana's own block time for the close transaction matched the index, and `getAccountInfo` returned nothing.

So after about an hour, a job's on-chain account is gone, and the finish transaction is the only on-chain record of its result. Jobs that never got a result keep their account open.

## 4. Browser access (CORS) and rate limits

Probed on 18 Dec with `Origin: https://blankcheck.example`.

| Source | Browser allowed? | Limits seen |
|---|---|---|
| Nosana API `dashboard.k8s.prd.nos.ci/api` | Yes, echoes the origin (GET only) | Job list: `RateLimit-Limit: 3000`, `RateLimit-Reset: 86400`, so about 3,000 calls a day. Single-job and events calls showed no limit headers |
| Solana `api.mainnet-beta.solana.com` | **No: 403 with an Origin header** | Fine from Node |
| Ironforge RPC (`@nosana/kit` default community key) | Yes, `*` | Shared, rate-limited key |
| `gateway.pinata.cloud` raw blocks | Yes, `*` | none shown |
| `ipfs.filebase.io` raw blocks | Yes, `*` | none shown |
| `trustless-gateway.link` | Yes when up | 525/526 errors on 18 Dec |
| `arweave.net` (data, GraphQL) | Yes, `*` | none shown |
| `turbo-gateway.com` | Yes, `*` | `ratelimit-limit: 453` general, 150 concurrent |
| Turbo upload `upload.ardrive.io` | Yes, `*` | 105 KiB an item, 10 MiB per key and per IP for life |

**What I'll do:** the browser reads Nosana and IPFS directly. For Solana, the site uses a CORS-friendly RPC, with Ironforge's public key first. If that proves unreliable, add the small stateless proxy from the prompt, allowing only `getTransaction`, `getAccountInfo` and `getSignaturesForAddress`. Bytes are still hashed in the browser either way. The "Check our count" button re-judges 10 jobs, which uses about 20 Nosana calls from the visitor's own IP.

## 5. Private job, full result with the API key: waiting

Needs the Nosana credits and an API key in `.env`. What I'll check: `GET /deployments/{deployment}/jobs/{job}` returns `confidential` and `jobResult`, and how long that result stays readable.

## 6. Who signs for a credit-paid job: partly answered

From the data: in 500 recent completed jobs, 486 (97%) were paid by `crd2WxZ2UxFDhtitCpzVWNUxqu3rVjgzMwF8At9xePo`, the credits account, and were deployed by one of 6 `project` addresses. 478 of them came from the deployment manager.

From `@nosana/api` 3.2.4: deployments run under a **vault**, a key created and held by Nosana's deployment manager (`/deployments/vaults`, `/deployments/vaults/create`, "get or create the caller's shared vault"). The schema has a withdraw route but no route to export the vault's secret key.

**Likely conclusion, to confirm once credits arrive:** for credit jobs the on-chain deployer is a Nosana-held vault, and the user doesn't hold its key. If that is right, a "signed by the deployer" seal only works for wallet-paid jobs, which were about 3% of recent jobs.

**Proposed honest label for credit users** (needs the owner's decision, see the note to Greg): the owner puts their seal key's public key in the job definition before deploying. The definition's CID is on chain (`ipfsJob`), so anyone can check that the receipt's signer is the key the job itself named. Label it **"Signed by the key named in the job"**, separate from **"Signed by the deployer"** and **"Signed by another key"**. Still to test: does the deployment manager keep custom fields in the job definition?

## 7. Arweave test receipt: dry run works, upload waiting for a yes

`node scripts/phase0/arweave-test-receipt.mjs` → [`phase0/arweave-test-dry-run.txt`](phase0/arweave-test-dry-run.txt)

Builds a receipt for the BLANK fixture job, makes a commitment with RFC 8785 JSON and a fresh 32-byte salt, and signs it as an ANS-104 data item with a throwaway ed25519 key. It came to 856 bytes, and `DataItem.verify` passed. Nothing was sent. `--upload` will upload it, read it back from `arweave.net` and `turbo-gateway.com`, and time block confirmation through GraphQL.

## 8. Scanner cost

`node scripts/phase0/scanner-cost.mjs 10 4` and `15 24` → [`phase0/scanner-cost.txt`](phase0/scanner-cost.txt)

The cheapest priced market is `nvidia-3060-community`, at $0.0360 an hour including the 10% network fee.

- Plan: 4 runs a day, 10 minutes each → **$0.024 a day, $0.72 per 30 days**.
- Worst case: hourly runs of 15 minutes → $0.216 a day, $6.48 per 30 days.

Both fit well inside $70. The numbers assume billing per second of run time, which the first real job's cost will confirm (each job's real cost goes in the ledger). The tighter limits are not money. They are Nosana's 3,000 API calls a day (a 6-hourly scan of new jobs needs about 10 to 40 calls) and Turbo's 10 MiB lifetime per key.

## Decisions (18 Dec, Greg)

- **Credit-paid seals** (revised in the review below): shown as information, labelled **"Signed by the key named in the job"**. The gate stays at 1 for these by default. An opt-in `--trust-named-key` flag lets whoever runs the gate accept them, and the output says the flag was used. The CLI makes a fresh key for each job, so the public key in the job definition can't link an owner's jobs together. Only the public key goes in the job; the secret key stays in the owner's reveal file.
- **Arweave test:** no test receipt for someone else's job. The first upload will be a seal of one of our own jobs, after the credits arrive and after Greg says yes.

## Review changes (18 Dec, from Greg's Phase 0 review)

### R1. A key in the job definition: only the CLI route can work

Deployment-manager private jobs all share one on-chain definition, `QmZPu3Qq8eUpME3NrieQ1YFWrQm2xsyD4E4AMx3e3CuR85`. Its send and receive both point to `https://deployment-manager.k8s.prd.nos.ci/deployments/jobs/%%global.job%%/…`, and `ops` is empty. The real definition is fetched privately, so a key placed in it is never public. **The deployment-manager route can't carry a named key.**

The other route is job `FsH34LW8H3tgTTrANrPrjGJkiQLiQ5ft8TFbpBWyaTen`: posted by the CLI (`type: "cli"`), paid with credits, with send and receive logistics `api-listen` and a public `meta` (`{"trigger":"cli"}`). Its definition `QmYBbVdWFgfoTEdPT7mnaXJz6zQzfKb1Pts4A5B9kDMBph` is also shared by other CLI jobs (for example the self-paid account `924BrW…`), because the content is identical. Adding our public key to `meta` is what would make a definition unique and public.

**The 1-minute window.** `ApiListenResultReturnStrategy.js` waits `1 * 60 * 1000` ms (its comment says 2 minutes; the code says 1) for the poster to collect the result. After that it rejects with `Results were not collected before the timeout.`, the host publishes a blank result with that error, and the result is gone for the owner too. FsH34 is one such job.

**Plan when credits arrive:** post one private job through the CLI route with `api-listen` logistics and our fresh public key in `meta`. Check that the key appears in the public definition on IPFS, and that `seal` collects the result in time.
- The `seal`/`watch` command must already be listening when the job ends. If it misses the window, it says plainly: "The result was not collected within 1 minute of the job ending, so the host did not keep it. Nothing can be sealed for this job." It exits non-zero and writes no receipt.
- **If this route fails,** credit-paid seals are labelled **"Signer not verified"**, shown as information only, and never pass the gate. There is no flag to override that.
- **If it works,** the label is "Signed by the key named in the job", and the gate still gives 1 unless `--trust-named-key` is used.

### R2. "Payer = project" does not mean a user's own wallet

`node scripts/phase0/definitions-and-payers.mjs 20` → [`phase0/definitions-and-payers.json`](phase0/definitions-and-payers.json), [`.txt`](phase0/definitions-and-payers.txt). In 1,000 recent jobs, 982 were paid with credits and 18 had payer = project. Those 18 came from 4 accounts:

| Account | Jobs | What it posts | Likely key holder |
|---|---|---|---|
| `7RnWNc…` | 4 | the deployment manager's shared definition | Nosana vault |
| `5UmbWf…` | 1 | the deployment manager's shared definition | Nosana vault |
| `924BrW…` | 6 | the shared CLI `api-listen` definition | the user (CLI wallet) |
| `GaEavH…` | 7 | its own public definition with 1 op, no logistics | the user |

In every posting transaction sampled, the `project` signs as `authority`, and the fee payer is the project or the credits account. One vault (`5Wp6xM…`) posts both deployment-manager jobs and shared-definition jobs. **Signatures can't show who holds a key.** So the rule is: if a job's definition sends or receives through the deployment manager, its deployer is treated as a Nosana-held vault, whoever paid. A seal for such a job can only be "Signed by the deployer" if Nosana itself signed it, and that never counts as the owner's seal. For other jobs, "Signed by the deployer" means exactly that: the job's on-chain deployer key signed. It does not claim who holds that key.

### R3. Stricter LOST rule: neither number changes

`node scripts/phase0/recheck-lost.mjs <scan> <out> LOST` refetches every LOST job and tests both rules.
- First 1,000: **112 of 112** match `Failed to publish the job result`. The CID is unchanged for all 112. ([output](phase0/recheck-lost-first-1000.txt))
- 10,000: **1,069 of 1,069** match, CIDs unchanged. One job also has an unrelated "Failed to post results" error. ([output](phase0/recheck-lost-10k.txt))

The published 112 stands.

### R4. Blank results with a delivery error get their own verdict

`node scripts/phase0/recheck-lost.mjs <scan> <out> BLANK` → [first 1,000](phase0/recheck-blank-first-1000.txt), [10,000](phase0/recheck-blank-10k.txt). No job had more than one error.

| BLANK jobs | First 1,000 | 10,000 |
|---|---|---|
| no error | 134 | 699 |
| `Failed to post results to <deployment manager>.` (from `ApiResultReturnStrategy.js`) | 1 | 69 |
| `Results were not collected before the timeout.` (from `ApiListenResultReturnStrategy.js`) | 1 | 29 |
| an error with no text (`{}`) | 0 | 28 |

**Change:** a new verdict `UNDELIVERED`, shown as "Success, but the result was never delivered". It comes after LOST and before BLANK, with gate 1, and shows the host's error word for word (cleaned for display). It covers both delivery errors: either way the owner may not have the result either. A blank result with an empty error stays `BLANK`, with the note "an error was recorded but has no text".

**Effect on published numbers:** the first 1,000 become 134 blank and 2 undelivered (was 136 blank). "Success with nothing behind it" stays 248 of 958, and counts UNDELIVERED with BLANK and LOST.

### R5. The 10,000 jobs, day by day

`node scripts/phase0/by-day.mjs evidence/scans/scan-2026-12-18T12-05-34-240Z.json` → [`phase0/by-day.txt`](phase0/by-day.txt). The biggest accounts are worked out within each day. 12 and 18 Dec are partial days.

| Day (UTC) | Jobs | Success with nothing behind it: all | without biggest | without two biggest | Accounts | Biggest share |
|---|---|---|---|---|---|---|
| 12 Dec | 463 | 100/445 (22.5%) | 39/65 (60.0%) | 27/53 (50.9%) | 15 | 82.5% |
| 13 Dec | 1,028 | 225/981 (22.9%) | 125/169 (74.0%) | 93/137 (67.9%) | 23 | 80.4% |
| 14 Dec | 1,768 | 329/1,731 (19.0%) | 167/279 (59.9%) | 152/158 (96.2%) | 26 | 82.5% |
| 15 Dec | 1,976 | 326/1,945 (16.8%) | 121/178 (68.0%) | 31/87 (35.6%) | 19 | 89.8% |
| 16 Dec | 1,901 | 341/1,841 (18.5%) | 153/188 (81.4%) | 103/138 (74.6%) | 24 | 87.7% |
| 17 Dec | 1,872 | 401/1,795 (22.3%) | 202/264 (76.5%) | 96/158 (60.8%) | 28 | 82.2% |
| 18 Dec | 992 | 172/958 (18.0%) | 92/291 (31.6%) | 64/75 (85.3%) | 15 | 67.6% |

**How it moves:** across all jobs the share is steady, between 16.8% and 22.9% each day. Leaving out the biggest accounts makes it swing widely (31.6% to 96.2%), because what is left is a few small accounts, and one account can dominate a day. Any figure "without the biggest" must always come with its sample size.

### R6. Solana RPC for the public site

We won't depend on the Ironforge key that ships with `@nosana/kit`. The site will use our own free RPC key locked to our domain, or the small stateless proxy (allowing only `getTransaction`, `getAccountInfo` and `getSignaturesForAddress`). Greg creates the account when we reach the website. Node, the CLI and the scanner use whatever RPC the user sets in `SOLANA_RPC_URL`, and fall back to the public mainnet RPC.

### R7. Snapshots under 30 KB

Each scanner snapshot will be **at most 30,000 bytes**, checked before signing and enforced by a test. At 4 runs a day from 19 Dec to 28 Feb (72 days), that is 288 snapshots and at most 8,640,000 bytes, inside the 10,485,760-byte lifetime limit, with about 1.8 MB to spare.
- **Format:** a summary, a table of deployers (an index, not names on the site), and one compact entry per job (address and a one-letter verdict, about 47 bytes). About 500 new jobs per 6-hour run comes to about 24 KB.
- **If a run's jobs don't fit,** the snapshot covers the newest jobs that fit and states the exact time range it covers. It never silently drops jobs.
- **Keys:** the 10 MiB cap is per key and per IP address. The scanner uses its own upload key, and receipts and any Arweave copy of the website use different keys. Uploads from our own machine share one IP's 10 MiB, so the website's Arweave copy needs its own byte budget (to plan with the website).
