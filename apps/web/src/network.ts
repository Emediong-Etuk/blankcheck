import './common.js';
import { checkJob, VERDICTS, type VerdictCode } from '@blankcheck/core';
import { countValue } from './count.js';
import { CHECK_OPTIONS, fmtInt, fmtUtc, h, pct, reducedMotion, short, tone } from './common.js';

interface Group { jobs: number; accounts: number; markedSuccess: number; nothingBehind: number; counts: Record<string, number> }
interface Snapshot {
  v: 1; kind: 'saved-scan' | 'live-scan'; scanFile: string; scanSha256: string; takenAt: string; oldest: string; newest: string;
  biggestSharePct: number; groups: Record<'all' | 'withoutBiggest' | 'withoutTwoBiggest', Group>; sample: [string, string][];
}

const REPO = 'https://github.com/Emediong-Etuk/blankcheck/blob/main/';
const ORDER: VerdictCode[] = ['EXIT_0', 'NONZERO', 'BLANK', 'UNDELIVERED', 'LOST', 'FAILED', 'NO_RESULT', 'UNCLEAR'];
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Show untrusted snapshot fields only after checking their shape. */
function valid(s: unknown): s is Snapshot {
  const x = s as Snapshot;
  return !!x && x.v === 1 && typeof x.takenAt === 'string' && !!x.groups?.all && Array.isArray(x.sample)
    && x.sample.every((p) => Array.isArray(p) && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(p[0])));
}

let counting = 0;
/** Count up once. Any later render cancels it, so it can never overwrite a newer number. */
function countUp(el: HTMLElement, to: number, fmt: (n: number) => string) {
  if (reducedMotion()) { el.textContent = fmt(to); return; }
  const t0 = performance.now(), dur = 900;
  const tick = (t: number) => {
    el.textContent = fmt(countValue(t - t0, dur, to));
    if (t - t0 < dur) counting = requestAnimationFrame(tick); else { counting = 0; el.textContent = fmt(to); }
  };
  counting = requestAnimationFrame(tick);
}

function renderDated(s: Snapshot) {
  $('dated').replaceChildren(
    h('p', { class: 'when' }, s.kind === 'saved-scan' ? `From a saved scan, not live. Scanned ${fmtUtc(s.takenAt)}.` : `Scanned ${fmtUtc(s.takenAt)}.`),
    h('p', {}, `${fmtInt(s.groups.all.jobs)} completed jobs that finished between ${fmtUtc(s.oldest)} and ${fmtUtc(s.newest)}, from Nosana's public index.`),
    h('p', { class: 'fine' }, 'The scan file and its fingerprint (sha256 ', h('code', {}, short(s.scanSha256, 10, 6)), ') are in the repo: ', h('a', { href: REPO + s.scanFile }, 'see the scan'), '.'),
  );
}

let animated = false;
function renderGroup(s: Snapshot, key: keyof Snapshot['groups']) {
  const g = s.groups[key];
  const share = g.markedSuccess ? (g.nothingBehind / g.markedSuccess) * 100 : 0;
  const pctEl = $('headline-pct');
  if (!animated) { animated = true; countUp(pctEl, share, (n) => `${n.toFixed(1)}%`); } else { cancelAnimationFrame(counting); counting = 0; pctEl.textContent = `${share.toFixed(1)}%`; }
  $('headline-sub').textContent = `${fmtInt(g.nothingBehind)} of ${fmtInt(g.markedSuccess)} jobs marked success were blank, lost or never delivered. Sample: ${fmtInt(g.jobs)} jobs from ${g.accounts} accounts.`;
  $('group-note').textContent = key === 'all'
    ? `The biggest account posted ${s.biggestSharePct}% of these jobs. Use the switch to see the rest without it. Accounts are never named.`
    : `Smaller sample: ${fmtInt(g.jobs)} jobs from ${g.accounts} accounts. Small samples swing more, so read these with care.`;

  const max = Math.max(...ORDER.map((c) => g.counts[c] ?? 0), 1);
  const rows = ORDER.map((c) => {
    const n = g.counts[c] ?? 0;
    const bar = h('span', { class: `bar ${tone(c) === 'is-shown' ? 'shown' : tone(c) === 'is-notshown' ? 'notshown' : 'other'}`, 'aria-hidden': 'true' });
    bar.style.setProperty('--p', String((n / max) * 100));
    return h('tr', {},
      h('td', {}, h('span', { class: 'vname' }, VERDICTS[c].label), bar),
      h('td', {}, fmtInt(n)),
      h('td', {}, pct(n, g.jobs)));
  });
  $('bars').querySelector('tbody')!.replaceChildren(...rows);
}

async function recount(s: Snapshot) {
  const btn = $<HTMLButtonElement>('recount-btn');
  const st = $('recount-status');
  const table = $('recount-table');
  const body = table.querySelector('tbody')!;
  btn.disabled = true;
  // 10 distinct jobs, chosen at random in this browser.
  const pool = [...s.sample];
  const picks: [string, string][] = [];
  const rnd = new Uint32Array(10);
  crypto.getRandomValues(rnd);
  for (let k = 0; k < 10 && pool.length; k++) picks.push(pool.splice(rnd[k]! % pool.length, 1)[0]!);

  body.replaceChildren(...picks.map(([a, was]) => h('tr', { 'data-job': a },
    h('td', {}, h('a', { href: `/?job=${a}` }, short(a, 6, 4))), h('td', {}, VERDICTS[was as VerdictCode]?.label ?? was), h('td', {}, 'Checking…'), h('td', {}, ''))));
  table.hidden = false;
  let done = 0, same = 0, differ = 0, cant = 0;
  st.textContent = 'Checking 10 jobs against Solana and IPFS…';
  const queue = [...picks];
  const worker = async () => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      const [a, was] = p;
      const tr = body.querySelector(`tr[data-job="${a}"]`)!;
      let now = '', verdict = '';
      try {
        const r = await checkJob(a, CHECK_OPTIONS);
        verdict = r.verdict.code; now = r.verdict.label + (r.verdict.source === 'index' ? " (Nosana's index only)" : '');
      } catch { now = "Couldn't check"; }
      const cells = tr.querySelectorAll('td');
      cells[2]!.textContent = now;
      if (!verdict || verdict === 'UNREADABLE' || verdict === 'UNCLEAR' && was !== 'UNCLEAR') { cells[3]!.textContent = "Can't tell"; cant++; }
      else if (verdict === was) { cells[3]!.append(h('span', { class: 'yes' }, 'Same')); same++; }
      else { cells[3]!.append(h('span', { class: 'no' }, 'Different')); differ++; }
      done++;
      st.textContent = `Checked ${done} of ${picks.length}.`;
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  st.textContent = `${same} of ${picks.length} match the scan.` + (differ ? ` ${differ} differ: shown above, not hidden.` : '') + (cant ? ` ${cant} couldn't be checked right now.` : '');
  btn.disabled = false;
  btn.textContent = 'Check 10 more';
}

async function main() {
  let s: unknown;
  try {
    const res = await fetch('/snapshot.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(String(res.status));
    s = await res.json();
  } catch {
    $('dated').replaceChildren(h('p', { class: 'when' }, "We couldn't load the scan."), h('p', {}, 'Check your connection and reload the page.'));
    return;
  }
  if (!valid(s)) { $('dated').replaceChildren(h('p', { class: 'when' }, 'The scan file is not in the expected format, so nothing is shown.')); return; }
  renderDated(s);
  renderGroup(s, 'all');
  $('group-switch').addEventListener('change', (e) => renderGroup(s as Snapshot, (e.target as HTMLInputElement).value as keyof Snapshot['groups']));
  $('recount-btn').addEventListener('click', () => void recount(s as Snapshot));
}
void main();
