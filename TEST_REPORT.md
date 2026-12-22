# Test report

**Date:** 18 December 2026. **Commit:** `0644fda` and later. **Scope so far:** the core checker, the CLI, and the website's Check and Network pages. Seal, Match and the scanner are not built yet, so they are not tested yet.

## Commands

```bash
npm test                 # offline: 126 tests, no network
npm run coverage         # same, with coverage
npm run test:live        # 8 checks against Nosana mainnet, Solana and IPFS
npm run typecheck        # TypeScript strict: core, CLI and website
npm run e2e              # website in Chromium, Firefox and WebKit at 360, 768 and 1440 px
```

## Counts

| Suite | Tests | Result |
|---|---|---|
| `judge.test.ts`: every verdict rule and boundary, stop reasons, gate (including cut short), index mapping | 39 | pass |
| `bytes.test.ts`: base58 against `@solana/kit`, CIDs, dag-pb, text cleaning, input parsing | 12 | pass |
| `property.test.ts`: 20,000 random or broken records per property | 3 | pass |
| `fixtures.test.ts`: 222 real jobs replayed offline, decoder against `@nosana/kit`, cut-short gate, 50 agent labels | 9 | pass |
| `failure.test.ts`: outages, 429s, slow and half replies, wrong bytes, lying index, null transactions, progress hook | 19 | pass |
| `ipfs.test.ts`: results split over many blocks | 4 | pass |
| `cli.test.ts`: `--wait`, report safety, MCP tool | 14 | pass |
| `apps/web/test/rpc-proxy.test.ts`: the site's Solana proxy refuses other methods, batches, URLs, big bodies and big replies, and never leaks its key | 13 | pass |
| `mainnet.live.test.ts` (live, run separately) | 8 | pass, 18 Dec |

**Website (Playwright):** 23 tests × 3 engines × 3 widths = 207 runs: **204 pass, 3 skipped** (WebKit doesn't tab to buttons by default, so the keyboard-tab test is skipped there; the tour's keyboard test still runs). They replay saved jobs offline, under the real Content Security Policy, and cover: the three examples, share links, explorer links with spaces, bad input (nothing fetched), Solana down (index only, gate 2), everything down, offline, a script hidden in a job record (not run), only allowed hosts contacted, no sideways scrolling, the tour (starts on `?tour=1`, runs a real check, keyboard, stays on screen, stays closed), the Network page's figures and switch, no account named, a broken snapshot, and "Check our count" re-judging 10 jobs. axe finds no serious or critical WCAG 2.2 AA issues on either page. CI runs all of this on every push.

**Live in a browser, 18 Dec:** the three examples gave Clean exit, Nothing shown and Result lost, each checked against Solana and IPFS.

**Coverage** (core, v8): `judge.ts`, `gate.ts` and `index-record.ts` have **100% of statements and branches**, as required. Across all core files: 93.9% of statements and 88.8% of branches. The lowest branch coverage is in `chain.ts` (59%: the paths for missing loaded addresses and malformed instruction data), `ipfs.ts` (81%) and `net.ts` (81%).

## Real records

- **222 real jobs** in `fixtures/jobs/`, captured 18 Dec 2026 from the 10,000-job scan, spread over days and accounts. Every HTTP exchange is recorded, so each job replays offline.
- Verdicts: 61 EXIT_0, 32 NONZERO, 31 BLANK, 26 LOST, 21 FAILED, 20 UNDELIVERED, 16 NO_RESULT, 15 UNCLEAR.
- All 222 were **checked against Solana and IPFS**, and all replay to the same verdict.
- **Our transaction decoder agrees with `@nosana/kit`** on every recorded transaction, and our discriminators equal `@nosana/jobs-program`'s.
- **Nosana's index alone gives the same verdict as the chain check for all 222.** The index trims logs, but not anything the verdict depends on.
- **Against `scan.mjs`:** 20 jobs moved from BLANK to UNDELIVERED, the documented split. No other changes.
- **Labels by the AI agent, not a person:** 50 jobs (every 4th by address) were labelled by Claude, the AI agent building this project, reading their raw facts with no verdict shown ([`fixtures/label-sheet.txt`](fixtures/label-sheet.txt), [`fixtures/hand-labels.json`](fixtures/hand-labels.json)). 50 of 50 agree with `judge()`. That checks that the code does what its rules say. It is **not** an independent human review, because the same agent wrote both the rules and the code. The one judgement call it raised (job `DevjwrML…`, a step "stopped" with exit code 0) led to a rule change: a clean exit that was cut short now gets gate 1.
- **Labels by a person: waiting.** Greg has a sheet of 15 jobs with no verdicts shown ([`fixtures/person-label-sheet.md`](fixtures/person-label-sheet.md)). `npx tsx scripts/fixtures/compare-person.mts` will compare the answers with `judge()` and the gate. Results go here, including any disagreement.
- Result bytes were proven two ways: 126 by raw blocks hashed directly, and 80 by rebuilding the one-block file and hashing it. Each of the 80 rebuilt files also matched its raw block wherever both were recorded.

## What broke, and how it was fixed

1. **A fail-open bug in `judge()`.** A status of `"success"` followed by a hidden escape sequence was cleaned to `"success"` and judged as success. Fix: decide on the raw text, and clean only for display. Found by a unit test.
2. **Nosana's own IPFS gateway can't prove bytes.** It ignores `?format=raw`, so 0 of 18 matched in Phase 0. Fix: use gateways that serve raw blocks, or rebuild a one-block file exactly and hash it.
3. **Too slow at first:** 7–11 seconds per check. Fix: read the index in parallel, fetch only the one transaction that matters, and race the gateways. Now 1.4–3 seconds on warm runs, 5 seconds cold.
4. **The public Solana RPC sometimes returns `null` for a transaction it has.** One fixture was captured that way and was wrongly reported as "does not decode". Fix: ask once more, and if it's still `null`, report it as an outage and fall back to the labelled index, which can't pass.
5. **A bogus transaction hint from the index** was ignored, but the checker then relied on the index. Fix: it now asks Solana for the job's own transactions first.
6. Test-side problems, not product bugs: fast-check 5 has no default export, the replay helper refused unrecorded requests before tampering could run, and identical test chunks were stored once.

## Website bugs the browser tests caught

1. At 360 px the result grid grew to fit long transaction IDs and scrolled sideways (16 px). Fixed with `minmax(0, 1fr)` columns.
2. Flipping the account switch in the first second let the opening count-up animation write 19.5% back over the new figure. Fixed: a new render cancels the animation.
3. Vite inlined small font files as `data:` URLs, which the security policy blocks, so some fonts would have failed silently on the real site. Fixed: no asset inlining. Found only after the tests started applying the real policy.
4. The hidden result area still showed an empty receipt on the home page (seen in screenshots, not by a test). Fixed.

## Live-site review, 18 Dec: seven fixes, one test each

| # | Problem | Cause | Fix | Test |
|---|---|---|---|---|
| 1 | Network headline showed -2.4% at the start of its count-up | The browser's frame time can be a little earlier than the start time, so progress went negative | `countValue()` clamps progress to 0–1 and the value to 0–final | `apps/web/test/count.test.ts` (20,000 random frame times); `e2e/review.spec.ts` 1 records every value shown |
| 2 | Job 4nfxSNr6… said "Stop reason: none recorded", but its run was ended by the deployer | We read only the `complete` transaction that added the result later, not the earlier `end` | The checker now reads the `end` transaction on Solana and compares its signer with the job's deployer (in all 9 saved jobs with an `end`, the deployer signed it). Shown as "Stopped by the deployer" with the transaction link, in the site, CLI and MCP. Display only: no verdict, gate or count changes | `failure.test.ts` (deployer, another account, unreadable `end`, ended with no result); all 222 fixtures replay to the same verdicts; `cli.test.ts`; `e2e/review.spec.ts` 2 |
| 3 | "Everything is checked in your browser" overstated it | Solana data comes through our relay | The site and README now say what runs in the browser, what the relay does, and what that means for trust. `SECURITY.md` lists the relay as a trust limit | `e2e/review.spec.ts` 3; `apps/web/test/docs.test.ts` |
| 4 | Empty right side of the first screen on desktop | — | A receipt prints a real blank job by itself, from its saved record (no network), right of the box on desktop and below it on phones, instantly with reduced motion | `e2e/review.spec.ts` 4 (layout, no requests, no animations with reduced motion) |
| 5 | The tour ended without going anywhere | — | The last step's button is "Open the Network page" | `e2e/review.spec.ts` 5 |
| 6 | Console errors and warnings during a check | Four sources: our `Permissions-Policy` named an obsolete feature (Chrome warning); `trustless-gateway.link` often answers 525, and browsers log every failed third-party response; Safari warns about COOP without COEP; Firefox logged an error for cross-document view transitions on every link click, and warned that the tour used scroll-linked positioning | Removed `interest-cohort`; the site races Pinata, Filebase and Nosana's file gateway (the CLI keeps trustless as a fallback); removed COOP (no windows or popups to protect); replaced view transitions with a CSS fade-in; the tour card and spotlight are now placed on the page, not re-placed on every scroll. Cancelled requests to losing gateways are deliberate and are not console messages | `e2e/review.spec.ts` 6: no console errors or warnings across three checks, a click to the Network page and a scrolled tour, with all the real page headers applied, in all three engines |
| 7 | Live links not at the top of the README | — | Live site and `?tour=1` links are the README's first lines | `apps/web/test/docs.test.ts` |

## PageSpeed Insights (live site, measured by Greg)

After the fixes (after commit 4c2b75e):

| Run (UTC) | Performance | Accessibility | Best practices | SEO | CLS |
|---|---|---|---|---|---|
| Mobile, 22 Dec 2026 15:06 | 100 | 100 | 100 | 100 | 0 |
| Desktop, 22 Dec 2026 15:08 | 100 | 100 | 100 | 100 | 0 |
| Desktop, 22 Dec 2026 15:06 | 97 | 100 | 100 | 100 | 0.115 |
| Desktop, 22 Dec 2026 18:09 | 100 | 100 | 100 | 100 | 0 |
| Mobile, 22 Dec 2026 18:09 | 99 | 100 | 100 | 100 | 0.07 |

The 97 run: "How it checks" moved. Lighthouse blamed the Inter font, but the cause was the demo receipt: until the script runs it is empty, so when the script arrived after first paint the receipt printed and pushed the section down about 300 px (reproduced at 1350×940 with the script delayed: shift 0.089). Fixed in the third review below.

The 18:09 runs are after that fix (commit cca6e38). Mobile's 0.07 is `p.lede` rewrapping when Inter arrives: the size-matched fallback keeps text the same size on average, but one line can still break differently. It is under 0.1, so it is left as is.

Before the fixes (18 Dec 2026, 22:47 UTC):

| | Performance | Accessibility | Best practices | SEO |
|---|---|---|---|---|
| Desktop | 100 | 100 | 100 | 100 |
| Mobile | 90 | 100 | 100 | 100 |

Mobile lost points to layout shift (CLS 0.212): the job form moved when Inter and JetBrains Mono loaded. Fixed in the second review below. The earlier local Lighthouse run of accessibility, best practices and SEO is in [`evidence/site/lighthouse-2026-12-18.txt`](evidence/site/lighthouse-2026-12-18.txt).

## Third live-site review, 22 Dec

| # | Problem | Fix | Test |
|---|---|---|---|
| 1 | `?tour=1` did nothing if the tour had been finished before in that browser | An explicit `?tour=1` always starts it; the stored "tour done" key is gone (nothing is stored now). Closing the tour still removes `?tour=1` from the URL, so a reload stays closed | `e2e/review3.spec.ts`: finish the tour, open `?tour=1` again, it starts at step 1; skip, reload, it stays closed |
| 2 | Desktop layout shift 0.115 in one PageSpeed run | `#demo-receipt` reserves its printed height (45.7em, 570 px in all three engines) before the script runs | `e2e/review3.spec.ts`: with the script held back, "How it checks" keeps its layout position, and the printed receipt still fits the reserved height |

## Second live-site review, 22 Dec: two fixes, a test each

| # | Problem | Cause | Fix | Test |
|---|---|---|---|---|
| 1 | Tour step 5 ran past the right edge at 1440 px; its button wrapped to 3 lines | The card was clamped to `innerWidth`, which includes the scrollbar; four controls don't fit one row | Clamp to `clientWidth`; keep the spotlight inside the page; buttons never wrap, and the last step's button takes its own full-width row | `e2e/review2.spec.ts`: at every step, in every engine and width, with a real (space-taking) scrollbar: no sideways scroll, card inside the page, buttons on one line |
| 1b | Found while testing: on phones, a receipt stamp widened the page by 10 px while it waited to slam in | The stamp starts at 1.9x and holds that size during its delay | `main { overflow-x: clip }` | `e2e/review2.spec.ts`: page width sampled every frame while both stamps animate |
| 1c | Found while checking the live site: the tour card's glide between steps counted as layout shift (0.118 at 360 px; the home page itself was 0.000) | The glide animated `top` and `left` | The card and spotlight move with `transform`, which is not a layout shift | `e2e/review2.spec.ts`: layout shift under 0.1 through all five steps |
| 2 | Mobile layout shift 0.212 | Fallback fonts (Arial, Courier New) are a different size from Inter and JetBrains Mono, so text reflowed when they loaded | Size-matched fallback faces (Inter: 106.68% of Arial, ascent 0.96875, descent 0.2412; JetBrains Mono: Courier New's width, ascent 1.02, descent 0.30; measured in Chromium), so text keeps its size whenever the fonts arrive. Not preloaded: WebKit fetches same-origin fonts without CORS and Chromium and Firefox with it, so any one `<link rel=preload>` makes one engine download the font twice and warn in the console (tried and measured) | `e2e/review2.spec.ts`: fonts delayed 1.5 s, layout shift under 0.1 on both pages (was 0.195 at 360 px); the console test stays clean in all engines |

## What still isn't covered

- **No real result larger than one block has been seen** (the largest is 160,752 bytes). The multi-block path is tested only on synthetic data built the way IPFS builds it.
- Seal, Match, forgery tests, the scanner, the load test (10,000 jobs) and the privacy traffic test: these come with their phases.
- **Live site, 18 Dec:** https://blankcheck.emedionggregory12.workers.dev serves both pages with the full security headers, refuses disallowed RPC methods, and shows no policy violations in a browser. Solana's public RPC refuses all requests from Cloudflare Workers (403 with the `CF-Worker` header), so until our own RPC key is set every live check is "From Nosana's index only" and can't pass. The clean example showed gate 2, as it should.
- **With our own RPC key set (18 Dec):** the three examples gave Clean exit (gate 0), Nothing shown (gate 1) and Result lost (gate 1), all "Checked against Solana and IPFS", with no outages. The key appeared nowhere in the page or the RPC replies. "Check our count" on the live Network page re-checked 10 random jobs from the scan in 6 seconds: 10 of 10 matched.
- The live tests are run by hand; CI and scheduled runs are not set up yet.
- The CLI has not been tested on a clean machine from the README, or through `npx`. It isn't on npm yet.
- Branch coverage below 100% in `chain.ts`, `ipfs.ts` and `net.ts` (see above).
