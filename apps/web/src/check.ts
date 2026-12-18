import { checkJob, gate, InputError, isCutShort, parseJobInput, type CheckReport } from '@blankcheck/core';
import { CHECK_OPTIONS, fmtUtc, h, reducedMotion, STAMP, tone } from './common.js';
import { printReceipt, startPrinting } from './receipt.js';
import { initTour } from './tour.js';
import demo from './demo-blank.json';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = $<HTMLFormElement>('check-form');
const input = $<HTMLInputElement>('job');
const btn = $<HTMLButtonElement>('check-btn');
const err = $<HTMLParagraphElement>('job-error');
const result = $<HTMLElement>('result');
const receipt = $<HTMLElement>('receipt');
const panels = $<HTMLElement>('panels');
const status = $<HTMLParagraphElement>('status');

const SLOW_MS = 8000;
let run = 0;

function showError(msg: string | null) {
  err.hidden = !msg;
  err.textContent = msg ?? '';
  input.setAttribute('aria-invalid', msg ? 'true' : 'false');
}

function panel(cls: string, ...kids: (Node | string | null | false)[]) {
  return h('section', { class: `panel ${cls}` }, ...kids);
}

const SHOWS: Record<string, (r: CheckReport) => string[]> = {
  EXIT_0: (r) => (r.verdict.exitCodes.length === 1 ? ['1 step ran.', 'It ended with exit code 0.'] : [`${r.verdict.exitCodes.length} steps ran.`, 'Every one ended with exit code 0.']),
  NONZERO: (r) => [`${r.verdict.exitCodes.length} step${r.verdict.exitCodes.length === 1 ? '' : 's'} ran.`, `Exit codes: ${r.verdict.exitCodes.map((c) => c ?? 'none').join(', ')}.`],
  UNCLEAR: (r) => [r.verdict.exitCodes.length ? `Exit codes: ${r.verdict.exitCodes.map((c) => c ?? 'none').join(', ')}.` : 'A record that does not fit a pattern we can judge safely.'],
  BLANK: () => ['No steps that ran.', 'No exit codes, no output.'],
  UNDELIVERED: () => ['No steps that ran.', 'An error saying the result never reached its owner.'],
  LOST: () => ['No steps that ran.', 'An error saying the result could not be published.'],
  FAILED: () => ['A result whose status says it failed.'],
  NO_RESULT: () => ['No result at all. The job ended without one.'],
  STOPPED: () => ['The job was stopped before it finished.'],
  RUNNING: () => ['Nothing yet. The job is still queued or running.'],
  NOT_FOUND: () => ['No job at this address.'],
  UNREADABLE: () => ['A result is recorded, but we could not fetch or read it.'],
  MISMATCH: () => ['A file that does not match the fingerprint recorded on chain.'],
};

function renderPanels(r: CheckReport) {
  const v = r.verdict;
  const g = gate(v);
  const cut = isCutShort(v);
  const t = tone(v.code);
  const kids: HTMLElement[] = [];

  kids.push(panel('',
    h('p', { class: `verdict-tag ${cut ? 'is-notshown' : t}` }, cut ? 'Exit 0 · cut short' : STAMP[v.code]),
    h('h2', { class: 'verdict', id: 'verdict-h' }, v.label),
    h('p', {}, v.sentence),
    cut && v.stopReason ? h('p', { class: 'cut' }, h('strong', {}, 'Cut short: '), v.stopReason.text, ' It exited with 0, but did not end on its own.') : null,
    v.notes.length ? h('ul', { class: 'notes' }, ...v.notes.filter((n) => !n.startsWith('Cut short')).map((n) => h('li', {}, n))) : null,
    h('p', { class: 'badge' }, `Gate ${g.exit}: ${g.exit === 0 ? 'clean' : g.exit === 1 ? 'not clean' : "can't tell"}`, ' · ', v.sourceLabel),
  ));

  kids.push(panel('vs-panel', h('h2', {}, 'What Nosana says, and what the record shows'),
    h('div', { class: 'vs' },
      h('div', {}, h('h3', {}, 'Nosana says'), h('p', { class: 'says-val' }, v.claimedStatus ? `“${v.claimedStatus}”` : '—')),
      h('div', {}, h('h3', {}, 'The public record shows'), h('ul', {}, ...(SHOWS[v.code] ?? (() => [v.sentence]))(r).map((s) => h('li', {}, s)))),
    ),
    h('p', { class: 'fine' }, 'An exit code is the number a program returns when it stops. 0 means it ended without an error.'),
  ));

  const p = r.proof;
  const dl = h('dl', { class: 'proof' });
  const row = (k: string, ...val: (Node | string)[]) => dl.append(h('dt', {}, k), h('dd', {}, ...val));
  if (p.finishTx) row('Finish transaction', h('a', { href: `https://explorer.solana.com/tx/${encodeURIComponent(p.finishTx.signature)}`, rel: 'noopener noreferrer', target: '_blank', class: 'id' }, p.finishTx.signature), ` (${p.finishTx.instruction})`);
  else row('Finish transaction', 'none found');
  if (p.resultCid) row('Result CID', h('a', { href: `https://gateway.pinata.cloud/ipfs/${encodeURIComponent(p.resultCid)}`, rel: 'noopener noreferrer', target: '_blank', class: 'id' }, p.resultCid));
  else row('Result CID', 'none recorded');
  if (p.resultCid) {
    row('Bytes match the CID',
      p.bytesMatch === true ? h('span', { class: 'yes' }, 'Yes') : p.bytesMatch === false ? h('span', { class: 'no' }, 'No') : h('span', { class: 'no' }, 'Not checked'),
      p.bytesMatch === true ? ` · hashed in your browser${p.resultBytes ? `, ${p.resultBytes.toLocaleString('en-GB')} bytes` : ''}` : '');
  }
  row('Exit codes', v.exitCodes.length ? h('span', { class: 'id' }, v.exitCodes.map((c) => c ?? 'none').join(', ')) : 'none listed');
  const stop: (Node | string)[] = [];
  if (v.stopReason) stop.push(v.stopReason.text);
  if (p.ended) {
    if (stop.length) stop.push(' ');
    stop.push(p.ended.by === 'deployer' ? 'Stopped by the deployer' : 'Ended by an account other than the deployer', ' (',
      h('a', { href: `https://explorer.solana.com/tx/${encodeURIComponent(p.ended.signature)}`, rel: 'noopener noreferrer', target: '_blank', class: 'id', 'data-ended': '' }, 'end transaction'), ')');
  }
  row('Stop reason', ...(stop.length ? stop : ['none recorded']));
  row('Checked', fmtUtc(r.checkedAt));
  kids.push(panel('proof-panel', h('h2', {}, 'The proof'), h('p', { class: 'fine' }, 'The CID is a fingerprint of the result file: change one byte and it changes. Every line links to its public source.'), dl));

  if (r.outages.length) {
    kids.push(panel('outage', h('h2', {}, "Sources we couldn't reach"), h('ul', { class: 'notes' }, ...r.outages.map((o) => h('li', {}, o))),
      h('p', { class: 'fine' }, "This is an outage on their side, not a verdict. Anything that can't be checked counts as can't tell.")));
  }

  const url = `${location.origin}/?job=${encodeURIComponent(r.job)}`;
  const share = h('input', { type: 'text', readonly: true, value: url, 'aria-label': 'Share link' });
  const copy = h('button', { type: 'button' }, 'Copy');
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(url); copy.textContent = 'Copied'; } catch { share.select(); copy.textContent = 'Press Ctrl+C'; }
    setTimeout(() => (copy.textContent = 'Copy'), 2000);
  });
  kids.push(panel('share-panel', h('h2', {}, 'Share this check'), h('div', { class: 'share' }, share, copy), h('p', { class: 'fine' }, 'The link runs the same check again, fresh, for whoever opens it.')));

  panels.replaceChildren(...kids);
  if (!reducedMotion()) kids.forEach((k, i) => { k.style.animationDelay = `${i * 90}ms`; k.classList.add('in'); });
}

function renderState(title: string, body: string) {
  panels.replaceChildren(panel('state', h('strong', {}, title), h('p', {}, body)));
}

export async function check(raw: string, opts: { scroll?: boolean } = {}) {
  let job: string;
  try { job = parseJobInput(raw); } catch (e) {
    showError(e instanceof InputError
      ? "That doesn't look like a job address. Paste a 32 to 44 character address, like the examples below, or a Nosana explorer link."
      : 'Please paste a job address.');
    input.focus();
    return null;
  }
  showError(null);
  const me = ++run;
  input.value = job;
  history.replaceState(null, '', `/?job=${encodeURIComponent(job)}${location.search.includes('tour=1') ? '&tour=1' : ''}`);
  result.hidden = false;
  btn.disabled = true;
  btn.textContent = 'Checking…';
  status.textContent = 'Checking the job.';
  if (opts.scroll !== false) result.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });

  if (!navigator.onLine) {
    receipt.replaceChildren();
    renderState("You're offline", 'BlankCheck reads public records live. Connect to the internet and try again.');
    btn.disabled = false; btn.textContent = 'Check';
    status.textContent = "You're offline.";
    return null;
  }

  const printer = startPrinting(receipt, job);
  renderState('Reading the public record…', 'This usually takes a few seconds.');
  const slow = setTimeout(() => { if (me === run) renderState('Still checking…', 'Public IPFS gateways can be slow. We try several at once and keep the first answer whose bytes match.'); }, SLOW_MS);
  const STEP_TEXT = { index: "READING NOSANA'S RECORD", chain: 'READING SOLANA', bytes: 'HASHING THE RESULT' } as const;
  try {
    const r = await checkJob(job, { ...CHECK_OPTIONS, onStep: (s) => { if (me === run) printer.step(STEP_TEXT[s]); } });
    if (me !== run) return null;
    clearTimeout(slow);
    status.textContent = `Result: ${r.verdict.label}.`;
    renderPanels(r);
    await printReceipt(receipt, r);
    return r;
  } catch {
    if (me !== run) return null;
    clearTimeout(slow);
    receipt.replaceChildren();
    renderState('Something went wrong on our side', 'The check stopped unexpectedly. Please try again. If it keeps happening, the code is on GitHub.');
    status.textContent = 'The check failed.';
    return null;
  } finally {
    if (me === run) { btn.disabled = false; btn.textContent = 'Check'; }
  }
}

form.addEventListener('submit', (e) => { e.preventDefault(); void check(input.value); });
input.addEventListener('input', () => { if (!err.hidden) showError(null); });
document.getElementById('examples')!.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-job]');
  if (b) void check(b.dataset.job!);
});

const initial = new URLSearchParams(location.search).get('job');
if (initial) void check(initial, { scroll: false });
initTour(check);

// The first screen's demo: a real blank job, printed from its saved record when it comes into view.
const demoEl = document.getElementById('demo-receipt');
if (demoEl) {
  const print = () => void printReceipt(demoEl, demo.report as unknown as CheckReport);
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); print(); } }, { threshold: 0.25 });
    io.observe(demoEl);
  } else print();
}
