import { checkJob, COMPLETE_GRACE_SECONDS, type CheckOptions, type CheckReport } from '@blankcheck/core';

/** Parse "30m", "90s", "2h", "45" (seconds). */
export function parseDuration(s: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*(s|m|h)?$/i.exec(s.trim());
  if (!m) throw new Error(`Not a duration: "${s}". Use for example 90s, 30m or 2h.`);
  const n = Number(m[1]) * ({ s: 1, m: 60, h: 3600 }[(m[2] ?? 's').toLowerCase() as 's' | 'm' | 'h']);
  if (!Number.isFinite(n) || n <= 0 || n > 7 * 86400) throw new Error('A wait must be more than 0 and at most 7 days.');
  return n;
}

/**
 * Is this report final? Unlike `while (!job.ipfsResult)`, a job that completed
 * with no result is final, once the short window in which `complete` may still add one has passed.
 */
export function isFinal(r: CheckReport, now: number): boolean {
  const c = r.verdict.code;
  if (c === 'RUNNING' || c === 'NOT_FOUND') return false;
  if (r.outages.length > 0 && r.verdict.source !== 'chain+ipfs') return false;
  if (c === 'NO_RESULT') {
    const ended = r.proof.finishTx?.blockTime;
    return ended == null || now - ended >= COMPLETE_GRACE_SECONDS;
  }
  return true;
}

export interface WaitOptions extends CheckOptions {
  waitSeconds: number;
  pollSeconds?: number;
  onPoll?: (r: CheckReport, elapsed: number) => void;
  sleep?: (ms: number) => Promise<void>;
}

export async function checkUntilFinal(job: string, o: WaitOptions): Promise<{ report: CheckReport; timedOut: boolean }> {
  const now = o.now ?? (() => Math.floor(Date.now() / 1000));
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  const start = now();
  const poll = o.pollSeconds ?? 20;
  for (;;) {
    const report = await checkJob(job, o);
    const elapsed = now() - start;
    if (isFinal(report, now())) return { report, timedOut: false };
    o.onPoll?.(report, elapsed);
    if (elapsed + poll > o.waitSeconds) return { report, timedOut: true };
    await sleep(poll * 1000);
  }
}
