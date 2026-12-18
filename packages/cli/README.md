# blankcheck

Check what a finished [Nosana](https://nosana.com) job's public record really shows, and gate CI or AI agents on it.

On Nosana a job can say "success" while its public result lists nothing that ran. Private jobs look like that by design; failed uploads and undelivered results look the same. `blankcheck` reads the job's finishing transaction on Solana, rebuilds the result CID from it, fetches the result from IPFS, checks the bytes match, and tells you what is really shown.

No wallet, no key. It only sends read requests to Nosana's API, Solana RPC and IPFS gateways.

```bash
npx blankcheck <job>                       # readable report
npx blankcheck gate <job>                  # exit 0 = clean, 1 = not clean, 2 = can't tell
npx blankcheck gate <job> --wait 30m       # wait for the job to finish first
npx blankcheck gate <job> --allow-killed   # accept exits 137/143 (services that run to their time limit)
npx blankcheck <job> --json
npx blankcheck mcp                         # read-only MCP server, one tool: check_job
```

`<job>` is a job address or an explorer link. Set `SOLANA_RPC_URL` (or `--rpc`) to use your own RPC.

## Verdicts

| Code | Meaning | Gate |
|---|---|---|
| `EXIT_0` | Every step exited with 0 | 0 |
| `BLANK` | Success, but nothing is shown (private jobs look like this) | 1 |
| `LOST` | Success, but the host could not publish the result | 1 |
| `UNDELIVERED` | Success, but the result never reached its owner | 1 |
| `NONZERO` | Success, but a step did not exit cleanly | 1 |
| `FAILED`, `STOPPED`, `NO_RESULT`, `MISMATCH` | Not clean | 1 |
| `RUNNING`, `NOT_FOUND`, `UNREADABLE`, `UNCLEAR` | Can't tell | 2 |

Only a clean exit checked against Solana and IPFS passes. An answer from Nosana's index alone never passes.

## Library

```ts
import { checkJob, gate } from 'blankcheck';

const report = await checkJob('4nfxSNr6NzMs8zHT6NpH5VGm8SednvF1CUPmkPh2CXZC');
console.log(report.verdict.code, gate(report.verdict).exit);
```

## Limits

It shows what the public record says, not whether the work was right. A host can report a false exit code. Some checks depend on Nosana's API and on IPFS pins staying up.
