/** Every verdict BlankCheck can give, in the order the rules are tried. First match wins. */
export const VERDICT_ORDER = [
  'NOT_FOUND',
  'RUNNING',
  'STOPPED',
  'NO_RESULT',
  'UNREADABLE',
  'MISMATCH',
  'FAILED',
  'LOST',
  'UNDELIVERED',
  'BLANK',
  'NONZERO',
  'UNCLEAR',
  'EXIT_0',
] as const;

export type VerdictCode = (typeof VERDICT_ORDER)[number];

export interface VerdictInfo {
  /** What people see. */
  label: string;
  /** One plain sentence that explains it. */
  sentence: string;
  /** Default gate exit code: 0 clean, 1 not clean, 2 can't tell. */
  gate: 0 | 1 | 2;
}

export const VERDICTS: Record<VerdictCode, VerdictInfo> = {
  NOT_FOUND: { label: "We can't find this job", sentence: 'No source we checked has a record of this job address.', gate: 2 },
  RUNNING: { label: 'Still going', sentence: 'The job is queued or running, so there is nothing to judge yet.', gate: 2 },
  STOPPED: { label: 'Stopped before finishing', sentence: 'The job was stopped on chain before it finished.', gate: 1 },
  NO_RESULT: { label: 'Completed with no result', sentence: 'The job ended, but no result was ever recorded on chain.', gate: 1 },
  UNREADABLE: { label: "We can't open the result", sentence: 'A result is recorded on chain, but we could not fetch it or read it.', gate: 2 },
  MISMATCH: { label: "The file doesn't match the chain", sentence: 'The result file we were given does not match the fingerprint (CID) recorded on chain.', gate: 1 },
  FAILED: { label: 'Failed', sentence: 'The published result says the job failed.', gate: 1 },
  LOST: { label: 'Success, but the result was lost', sentence: 'The status says success, but the host could not publish the result, so only an error note is public.', gate: 1 },
  UNDELIVERED: { label: 'Success, but the result was never delivered', sentence: 'The status says success, but the host could not hand the result to its owner, so nothing that ran is public and the owner may not have it either.', gate: 1 },
  BLANK: { label: 'Success, but nothing is shown', sentence: 'The status says success, but the public result lists nothing that ran. Private jobs look like this by design.', gate: 1 },
  NONZERO: { label: "Success, but the program didn't exit cleanly", sentence: 'The status says success, but at least one step ended with an exit code other than 0.', gate: 1 },
  UNCLEAR: { label: "Can't tell", sentence: 'The public record does not fit any pattern we can judge safely.', gate: 2 },
  EXIT_0: { label: 'Shows a clean exit', sentence: 'Every step in the public result ended with exit code 0.', gate: 0 },
};

/** Statuses Nosana uses for a failed job. */
export const FAILED_STATUSES: ReadonlySet<string> = new Set(['failed', 'init error', 'logistics-error', 'validation-error']);

/** Exact error texts from @nosana/node 1.1.114 (see evidence/phase0.md). */
export const LOST_ERROR = /^Failed to publish the job result\b/;
export const UNDELIVERED_ERRORS: readonly RegExp[] = [
  /^Results were not collected before the timeout\.?$/, // ApiListenResultReturnStrategy.js
  /^Failed to post results to \S+/, // ApiResultReturnStrategy.js
];

/** The CID @nosana/kit decodes from an all-zero on-chain result, and turns into null. */
export const EMPTY_RESULT_CID = 'QmNLei78zWmzUdbeRB3CiUfAizWUrbeeZh5K1rhAQKCh51';
export const JOBS_PROGRAM = 'nosJhNRqr2bc9g1nfGDcXXTXvYUmxD4cVwy2pMWhrYM';
