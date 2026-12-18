import { isCutShort, onlyKilled, type Verdict } from './judge.js';
import { VERDICTS } from './verdicts.js';

export interface GateOptions {
  /**
   * Accept jobs that were killed (only non-zero exits are 137/143) or cut short (exit 0 after a stop
   * or the time limit): services meant to run until they are stopped. Always said in the output.
   */
  allowKilled?: boolean;
}

export interface GateResult {
  /** 0 = clean, 1 = not clean, 2 = can't tell. */
  exit: 0 | 1 | 2;
  /** Why, in plain words. Always says when an option changed the answer. */
  reasons: string[];
}

/** Fail closed: only a clean exit, that ended on its own, checked against Solana and IPFS can pass. */
export function gate(v: Verdict, opts: GateOptions = {}): GateResult {
  const reasons = [`${v.label}. ${v.sentence}`];
  let exit = VERDICTS[v.code].gate;

  if (isCutShort(v)) {
    if (opts.allowKilled) {
      reasons.push(`Cut short: ${v.stopReason!.text} Passed only because --allow-killed was used.`);
    } else {
      exit = 1;
      reasons.push(`Cut short: ${v.stopReason!.text} Use --allow-killed for services meant to run until they are stopped.`);
    }
  }
  if (opts.allowKilled && onlyKilled(v)) {
    exit = 0;
    reasons.push('Passed only because --allow-killed was used: every non-zero exit was 137 or 143 (killed).');
  }
  if (exit === 0 && v.source !== 'chain+ipfs') {
    exit = 2;
    reasons.push("Only Nosana's index could be checked, not Solana and IPFS, so this can't pass.");
  }
  return { exit, reasons };
}
