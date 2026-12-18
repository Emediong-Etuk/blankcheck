import { cleanText, gate, isCutShort, VERDICTS, type CheckReport, type GateResult } from '@blankcheck/core';

const SHOWN = new Set(['EXIT_0']);

export interface Style { bold: (s: string) => string; blue: (s: string) => string; orange: (s: string) => string; dim: (s: string) => string }
export const plain: Style = { bold: (s) => s, blue: (s) => s, orange: (s) => s, dim: (s) => s };
export const ansi: Style = {
  bold: (s) => `\u001b[1m${s}\u001b[22m`,
  blue: (s) => `\u001b[34m${s}\u001b[39m`,
  orange: (s) => `\u001b[38;5;208m${s}\u001b[39m`,
  dim: (s) => `\u001b[2m${s}\u001b[22m`,
};

const when = (t: number | null | undefined) => (t ? new Date(t * 1000).toISOString().replace('.000Z', 'Z') : 'unknown');

/** A readable report. Every value from a source is cleaned before printing. */
export function renderReport(r: CheckReport, s: Style, g: GateResult = gate(r.verdict)): string {
  const v = r.verdict;
  const shown = SHOWN.has(v.code);
  const tone = shown ? s.blue : s.orange;
  const c = (x: unknown, max = 200) => cleanText(x, max);
  const lines: string[] = [];
  lines.push('');
  lines.push(`${s.bold('Job')}      ${c(r.job)}`);
  lines.push(`${s.bold('Verdict')}  ${tone(s.bold(v.label))}  ${s.dim(`(${v.code})`)}`);
  lines.push(`         ${v.sentence}`);
  if (isCutShort(v)) lines.push(`         ${s.orange(s.bold('Cut short'))}: ${c(v.stopReason!.text, 240)}`);
  lines.push(`${s.bold('Source')}   ${v.sourceLabel}`);
  lines.push('');
  lines.push(s.bold('What Nosana says next to what the public record shows'));
  lines.push(`  Says:   ${v.claimedStatus ? `status "${c(v.claimedStatus, 60)}"` : 'no status'}`);
  lines.push(`  Shows:  ${v.exitCodes.length ? `${v.exitCodes.length} step(s), exit codes ${v.exitCodes.map((x) => (x === null ? '?' : String(x))).join(', ')}` : 'no steps that ran'}`);
  if (v.stopReason) lines.push(`  Stop:   ${c(v.stopReason.text, 240)}`);
  if (r.proof.ended) lines.push(`  Ended:  ${r.proof.ended.by === 'deployer' ? 'Stopped by the deployer' : 'Ended by an account other than the deployer'} (end transaction ${r.proof.ended.signature})`);
  for (const e of v.errors.slice(0, 5)) lines.push(`  Error:  ${c(e, 240)}`);
  if (v.errors.length > 5) lines.push(`  …and ${v.errors.length - 5} more errors`);
  lines.push('');
  lines.push(s.bold('Proof'));
  const p = r.proof;
  if (p.finishTx) {
    lines.push(`  Finish transaction  ${c(p.finishTx.signature)} (${p.finishTx.instruction}, ${when(p.finishTx.blockTime)})`);
    lines.push(`                      https://solscan.io/tx/${c(p.finishTx.signature)}`);
  } else {
    lines.push('  Finish transaction  none found on Solana');
  }
  lines.push(`  Result CID          ${p.resultCid ? c(p.resultCid) : 'none recorded on chain'}`);
  if (p.resultCid) {
    lines.push(`  Bytes match CID     ${p.bytesMatch === true ? `yes (${p.resultBytes} bytes, ${p.blocks} block(s), via ${c(p.gateway)}${p.route === 'file' ? ', rebuilt as one block' : ''})` : p.bytesMatch === false ? 'NO' : 'not checked'}`);
  }
  if (p.host) lines.push(`  Host                ${c(p.host)}`);
  if (p.deployer) lines.push(`  Deployer            ${c(p.deployer)} ${s.dim("(from Nosana's index)")}`);
  lines.push(s.dim('  A CID is a fingerprint of the file: change one byte and it changes. An exit code is the number a program'));
  lines.push(s.dim('  ends with; 0 means it says it finished cleanly.'));
  if (r.indexVerdict && r.indexVerdict.code !== v.code) {
    lines.push('');
    lines.push(`${s.bold('Note')}     Nosana's index alone would say: ${r.indexVerdict.label} (${r.indexVerdict.code}).`);
  }
  for (const n of [...v.notes, ...r.notes]) lines.push(`${s.bold('Note')}     ${c(n, 240)}`);
  for (const o of r.outages) lines.push(`${s.bold('Outage')}   ${c(o, 240)} ${s.dim('(their side, not ours)')}`);
  lines.push('');
  lines.push(`${s.bold('Gate')}     ${g.exit === 0 ? s.blue('0 = clean') : g.exit === 1 ? s.orange('1 = not clean') : s.orange("2 = can't tell")}`);
  for (const x of g.reasons.slice(1)) lines.push(`         ${x}`);
  lines.push(s.dim(`         Checked ${when(r.checkedAt)}. "${VERDICTS[v.code].label}" says what the public record shows, not whether the work was right.`));
  lines.push('');
  return lines.join('\n');
}

/** The fields an AI agent gets. Structured only; never logs, never raw result text. */
export function agentView(r: CheckReport, g: GateResult) {
  return {
    job: r.job,
    verdict: r.verdict.code,
    label: r.verdict.label,
    explanation: r.verdict.sentence,
    source: r.verdict.source,
    gate: g.exit,
    clean: g.exit === 0,
    claimedStatus: r.verdict.claimedStatus,
    exitCodes: r.verdict.exitCodes,
    stopReason: r.verdict.stopReason?.kind ?? null,
    endedBy: r.proof.ended?.by ?? null,
    cutShort: isCutShort(r.verdict),
    // Host error texts are untrusted data: cleaned, capped and flagged as such.
    untrustedErrorTexts: r.verdict.errors.slice(0, 3).map((e) => cleanText(e, 160)),
    finishTx: r.proof.finishTx?.signature ?? null,
    resultCid: r.proof.resultCid,
    bytesMatchCid: r.proof.bytesMatch,
    outages: r.outages.map((o) => cleanText(o, 160)),
    checkedAt: r.checkedAt,
  };
}
