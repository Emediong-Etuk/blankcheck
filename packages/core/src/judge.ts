import { cleanText } from './text.js';
import { FAILED_STATUSES, LOST_ERROR, UNDELIVERED_ERRORS, VERDICTS, type VerdictCode } from './verdicts.js';

export type ChainState = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'STOPPED';

/** Where the facts behind a verdict came from. Never mixed. */
export type Source = 'chain+ipfs' | 'index';
export const SOURCE_LABEL: Record<Source, string> = {
  'chain+ipfs': 'Checked against Solana and IPFS',
  index: "From Nosana's index only",
};

/** Everything judge() needs. Built by checkJob() from Solana and IPFS, or by fromIndexRecord() from Nosana's index. */
export interface Evidence {
  source: Source;
  /** False when no source has any record of the job. */
  found: boolean;
  state: ChainState | null;
  /** 'empty': the chain records no result. 'present': a CID is recorded. */
  resultOnChain: 'empty' | 'present' | 'unknown';
  /** How fetching the result went. 'not-checked' is only allowed for source 'index'. */
  bytes: 'ok' | 'unreadable' | 'mismatch' | 'not-checked';
  /** The parsed result JSON (from IPFS for chain+ipfs, from the index otherwise). */
  result: unknown;
  /** Seconds since epoch, and the job's timeout in seconds, when known. */
  timing?: { startedAt?: number | null; endedAt?: number | null; timeout?: number | null };
}

export interface StopReason {
  kind: 'time-limit' | 'stopped' | 'host-failure' | 'signal';
  text: string;
}

export interface Verdict {
  code: VerdictCode;
  label: string;
  sentence: string;
  source: Source;
  sourceLabel: string;
  /** Exit code of each step, in order; null where a step has none. */
  exitCodes: (number | null)[];
  /** The status the published result claims, cleaned. */
  claimedStatus: string | null;
  stopReason: StopReason | null;
  /** Error texts from the result, cleaned and capped. Never logs. */
  errors: string[];
  /** Extra facts worth showing, in plain words. */
  notes: string[];
}

interface Op { exitCode?: unknown; status?: unknown }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Seconds of slack when deciding a job ran until its time limit. */
const TIME_LIMIT_SLACK = 60;

/** One job's evidence in, one verdict out. Pure: no network, no clock. */
export function judge(ev: Evidence): Verdict {
  const r = isObj(ev.result) ? ev.result : null;
  const ops: Op[] = r && Array.isArray(r.opStates) ? (r.opStates as unknown[]).map((o) => (isObj(o) ? o : {})) : [];
  const exitCodes = ops.map((o) => (typeof o.exitCode === 'number' && Number.isInteger(o.exitCode) ? o.exitCode : null));
  const errors = r && Array.isArray(r.errors) ? (r.errors as unknown[]).map((e) => cleanText(e)) : [];
  // Decide on the raw text; clean only for display. A status padded with hidden characters is not "success".
  const rawStatus = r && typeof r.status === 'string' ? r.status.toLowerCase() : null;
  const claimedStatus = r && typeof r.status === 'string' ? cleanText(r.status, 60).toLowerCase() : null;
  const stopReason = deriveStopReason(ops, exitCodes, ev.timing);
  const notes: string[] = [];

  const v = (code: VerdictCode): Verdict => ({
    code, label: VERDICTS[code].label, sentence: VERDICTS[code].sentence,
    source: ev.source, sourceLabel: SOURCE_LABEL[ev.source],
    exitCodes, claimedStatus, stopReason, errors, notes,
  });

  if (!ev.found) return v('NOT_FOUND');
  if (ev.state === 'QUEUED' || ev.state === 'RUNNING') return v('RUNNING');
  if (ev.state === 'STOPPED') return v('STOPPED');
  if (ev.state !== 'COMPLETED') return v('UNCLEAR');
  if (ev.resultOnChain === 'empty') return v('NO_RESULT');
  if (ev.resultOnChain !== 'present') return v('UNCLEAR');
  if (ev.bytes === 'unreadable') return v('UNREADABLE');
  if (ev.bytes === 'mismatch') return v('MISMATCH');
  if (ev.bytes === 'not-checked' && ev.source !== 'index') return v('UNCLEAR');
  if (!r) return v(ev.result === undefined ? 'UNREADABLE' : 'UNCLEAR');

  if (rawStatus !== null && FAILED_STATUSES.has(rawStatus)) return v('FAILED');
  if (rawStatus !== 'success') return v('UNCLEAR');

  if (ops.length === 0) {
    const raw = Array.isArray(r.errors) ? (r.errors as unknown[]).filter((e): e is string => typeof e === 'string') : [];
    if (raw.some((e) => LOST_ERROR.test(e))) return v('LOST');
    if (raw.some((e) => UNDELIVERED_ERRORS.some((re) => re.test(e)))) return v('UNDELIVERED');
    if (Array.isArray(r.errors) && (r.errors as unknown[]).some((e) => cleanText(e) === '{}' || cleanText(e) === '')) {
      notes.push('An error was recorded, but it has no text.');
    } else if (errors.length > 0) {
      notes.push('Errors were recorded; they are shown below.');
    }
    return v('BLANK');
  }

  if (exitCodes.some((c) => c !== null && c !== 0)) return v('NONZERO');
  if (exitCodes.some((c) => c === null)) return v('UNCLEAR');
  if (stopReason?.kind === 'time-limit') notes.push('Cut short: it exited with 0, but only after reaching its time limit.');
  if (stopReason?.kind === 'stopped') notes.push('Cut short: it exited with 0, but a step was stopped before it ended on its own.');
  return v('EXIT_0');
}

/**
 * Nosana doesn't publish the stop reason. It shows through: a step whose status is
 * "success" with a non-zero exit was ended by the host (time limit or the flow ending),
 * "stopped" means the poster or a restart stopped it, and 137/143 are SIGKILL/SIGTERM.
 */
export function deriveStopReason(ops: Op[], exitCodes: (number | null)[], timing?: Evidence['timing']): StopReason | null {
  const ran = timing?.startedAt != null && timing?.endedAt != null ? timing.endedAt - timing.startedAt : null;
  const hitLimit = ran !== null && timing?.timeout != null && timing.timeout > 0 && ran >= timing.timeout - TIME_LIMIT_SLACK;
  const statuses = ops.map((o) => (typeof o.status === 'string' ? o.status.toLowerCase() : ''));

  if (statuses.includes('stopped')) return { kind: 'stopped', text: 'A step was stopped before it ended on its own (by the poster, a restart or an update).' };
  if (hitLimit) return { kind: 'time-limit', text: `The job ran ${fmt(ran)}, which reached its time limit of ${fmt(timing!.timeout!)}.` };
  const killedOk = exitCodes.some((c, i) => c !== null && c !== 0 && statuses[i] === 'success');
  if (killedOk) return { kind: 'time-limit', text: 'The host ended a step that was still running, and still marked it success. This happens when a job reaches its time limit.' };
  const sig = exitCodes.find((c) => c === 137 || c === 143);
  if (sig !== undefined) {
    const failed = statuses.some((s) => s === 'failed');
    return failed
      ? { kind: 'host-failure', text: `A step was killed (exit ${sig}, ${sig === 137 ? 'SIGKILL' : 'SIGTERM'}) and marked failed, as when a host quits.` }
      : { kind: 'signal', text: `A step was killed (exit ${sig}, ${sig === 137 ? 'SIGKILL' : 'SIGTERM'}).` };
  }
  return null;
}

function fmt(seconds: number): string {
  if (seconds < 120) return `${Math.round(seconds)} seconds`;
  if (seconds < 7200) return `${Math.round(seconds / 60)} minutes`;
  return `${(seconds / 3600).toFixed(1)} hours`;
}

/**
 * A clean exit that didn't end on its own: a step was stopped, or the job ran into its time
 * limit (expired). The verdict stays EXIT_0; the gate treats it as not clean unless --allow-killed.
 */
export function isCutShort(v: Verdict): boolean {
  return v.code === 'EXIT_0' && (v.stopReason?.kind === 'stopped' || v.stopReason?.kind === 'time-limit');
}

/** Was this job killed by a signal only? Used by the gate's --allow-killed. */
export function onlyKilled(v: Verdict): boolean {
  return v.code === 'NONZERO' && v.exitCodes.every((c) => c === 0 || c === 137 || c === 143) && v.exitCodes.some((c) => c === 137 || c === 143);
}
