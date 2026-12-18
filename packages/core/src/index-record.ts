import type { ChainState, Evidence } from './judge.js';

const STATES: Record<number, ChainState> = { 0: 'QUEUED', 1: 'RUNNING', 2: 'COMPLETED', 3: 'STOPPED' };

/** A job as Nosana's dashboard API returns it (only the fields we read). */
export interface IndexJob {
  address?: string;
  state?: number;
  ipfsResult?: string | null;
  jobResult?: unknown;
  jobStatus?: string | null;
  project?: string;
  node?: string;
  market?: string;
  payer?: string;
  ipfsJob?: string;
  timeStart?: number | null;
  timeEnd?: number | null;
  timeout?: number | null;
  jobDefinition?: unknown;
}

/** Evidence from Nosana's index alone. Labelled as such; never upgraded to a chain check. */
export function fromIndexRecord(job: IndexJob | null | undefined): Evidence {
  if (!job || typeof job !== 'object') {
    return { source: 'index', found: false, state: null, resultOnChain: 'unknown', bytes: 'not-checked', result: undefined };
  }
  const state = typeof job.state === 'number' ? (STATES[job.state] ?? null) : null;
  return {
    source: 'index',
    found: true,
    state,
    resultOnChain: job.ipfsResult ? 'present' : state === 'COMPLETED' ? 'empty' : 'unknown',
    bytes: 'not-checked',
    result: job.jobResult === null ? undefined : job.jobResult,
    timing: { startedAt: job.timeStart ?? null, endedAt: job.timeEnd ?? null, timeout: job.timeout ?? null },
  };
}
