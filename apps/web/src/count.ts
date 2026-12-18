/**
 * The value shown at `elapsed` ms into a count-up to `to` over `dur` ms (ease-out cubic).
 * Clamped: the browser's frame time can be slightly earlier than the start time, which made
 * the progress negative and showed values below 0 (e.g. -2.4%).
 */
export function countValue(elapsed: number, dur: number, to: number): number {
  const k = dur > 0 ? Math.min(1, Math.max(0, elapsed / dur)) : 1;
  if (!Number.isFinite(k)) return to;
  const v = to * (1 - Math.pow(1 - k, 3));
  return to >= 0 ? Math.min(to, Math.max(0, v)) : Math.max(to, Math.min(0, v));
}
