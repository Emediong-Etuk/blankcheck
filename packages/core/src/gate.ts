import { onlyKilled, type Verdict } from './judge.js';
import { VERDICTS } from './verdicts.js';

export interface GateOptions {
  /** Accept jobs whose only non-zero exits are 137/143 (services meant to run until their time limit). */
  allowKilled?: boolean;
}

export interface GateResult {
  /** 0 = clean, 1 = not clean, 2 = can't tell. */
  exit: 0 | 1 | 2;
  /** Why, in plain words. Always says when an option changed the answer. */
  reasons: string[];
}

/** Fail closed: only a clean exit checked against Solana and IPFS can pass. */
export function gate(v: Verdict, opts: GateOptions = {}): GateResult {
  const reasons = [`${v.label}. ${v.sentence}`];
  let exit = VERDICTS[v.code].gate;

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
