#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { checkJob, gate, InputError, parseJobInput, type CheckOptions } from '@blankcheck/core';
import pkg from '../package.json' with { type: 'json' };
import { agentView, ansi, plain, renderReport } from './report.js';
import { checkUntilFinal, parseDuration } from './wait.js';

const HELP = `blankcheck ${pkg.version}: what does a finished Nosana job's public record really show?

Usage
  blankcheck <job>                         readable report
  blankcheck gate <job>                    exit 0 = clean, 1 = not clean, 2 = can't tell
  blankcheck gate <job> --wait 30m         wait for the job to finish first
  blankcheck mcp                           read-only MCP server with one tool, check_job

<job> is a job address or an explorer link.

Options
  --json             print JSON instead of text
  --allow-killed     gate: also pass jobs that were killed (exit 137/143) or cut short
                     (exit 0 after a stop or the time limit). Said in the output.
  --wait <time>      gate: keep checking until the job is final, up to e.g. 90s, 30m, 2h
  --rpc <url>        Solana RPC (default: $SOLANA_RPC_URL, else the public mainnet RPC)
  --api <url>        Nosana index API (default: $NOSANA_API, else Nosana's dashboard API)
  --no-color         plain text (also when NO_COLOR is set or output is not a terminal)
  -h, --help         this help
  -v, --version      version

No wallet and no key are needed. Nothing is sent anywhere except read requests
to Nosana's API, Solana RPC and IPFS gateways.`;

function fail(msg: string, code: number): never {
  process.stderr.write(`blankcheck: ${msg}\n`);
  process.exit(code);
}

async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        json: { type: 'boolean' },
        'allow-killed': { type: 'boolean' },
        wait: { type: 'string' },
        rpc: { type: 'string' },
        api: { type: 'string' },
        'no-color': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (e) {
    fail(`${(e as Error).message}\nRun "blankcheck --help" for usage.`, 2);
  }
  const { values: o, positionals: pos } = parsed;
  if (o.version) { process.stdout.write(`${pkg.version}\n`); return 0; }
  if (o.help || pos.length === 0) { process.stdout.write(`${HELP}\n`); return pos.length === 0 && !o.help ? 2 : 0; }

  const rpc = o.rpc ?? process.env.SOLANA_RPC_URL;
  const api = o.api ?? process.env.NOSANA_API;
  for (const [name, url] of [['--rpc', rpc], ['--api', api]] as const) {
    if (url && !/^https?:\/\//.test(url)) fail(`${name} must be an http(s) URL`, 2);
  }
  const opts: CheckOptions = { ...(rpc ? { rpc } : {}), ...(api ? { api } : {}) };
  const style = o['no-color'] || process.env.NO_COLOR || !process.stdout.isTTY ? plain : ansi;

  const [cmd, ...rest] = pos;
  if (cmd === 'mcp') {
    const { runMcp } = await import('./mcp.js');
    await runMcp(opts, pkg.version);
    return -1; // keep running
  }

  const isGate = cmd === 'gate';
  const target = isGate ? rest[0] : cmd === 'check' ? rest[0] : cmd;
  if (!target) fail('Give a job address or link.', 2);
  if ((isGate ? rest.length : cmd === 'check' ? rest.length : pos.length) > 1) fail('Give one job at a time.', 2);
  if (!isGate && (o.wait || o['allow-killed'])) fail('--wait and --allow-killed only apply to "blankcheck gate".', 2);

  let job: string;
  try { job = parseJobInput(target); } catch (e) { fail((e as Error).message, 2); }

  let report;
  let timedOut = false;
  try {
    if (isGate && o.wait) {
      const waitSeconds = (() => { try { return parseDuration(o.wait); } catch (e) { return fail((e as Error).message, 2); } })();
      ({ report, timedOut } = await checkUntilFinal(job, {
        ...opts, waitSeconds,
        onPoll: (r, t) => process.stderr.write(`  ${t}s: ${r.verdict.label}. Checking again…\n`),
      }));
    } else {
      report = await checkJob(job, opts);
    }
  } catch (e) {
    if (e instanceof InputError) fail(e.message, 2);
    fail(`the check could not run: ${(e as Error).message}`, 2);
  }

  const g = gate(report.verdict, { allowKilled: Boolean(o['allow-killed']) });
  if (timedOut) {
    g.exit = 2;
    g.reasons.push(`Still not final after waiting ${o.wait}.`);
  }
  if (o.json) {
    process.stdout.write(`${JSON.stringify({ ...agentView(report, g), reasons: g.reasons, notes: [...report.verdict.notes, ...report.notes] }, null, 2)}\n`);
  } else {
    process.stdout.write(renderReport(report, style, g));
  }
  return isGate ? g.exit : 0;
}

main(process.argv.slice(2)).then(
  (code) => { if (code >= 0) process.exit(code); },
  (e) => fail(`unexpected error: ${(e as Error).message}`, 2),
);
