# BlankCheck

On Nosana, a GPU job can say "success" and have nothing behind it. BlankCheck will show what a job's public record really proves.

**Status:** being built. This repo has the first scan so far.

## Run the scan
Needs Node 18 or newer. No install, no wallet, no key.

```bash
node scan.mjs 1000
```

## See my exact numbers
These are the 1,000 jobs I scanned on 17 December 2026:

```bash
node scan.mjs scan-2026-12-17T22-28-01-009Z.json
```
