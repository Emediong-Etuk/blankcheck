import { isCutShort, type CheckReport } from '@blankcheck/core';
import { fmtUtc, h, reducedMotion, short, STAMP, tone } from './common.js';

type Line =
  | { t: 'kv'; k: string; v: string; cls?: string }
  | { t: 'text'; v: string; cls?: string }
  | { t: 'rule' }
  | { t: 'blank' };

const LINE_MS = 70;

function linesFor(r: CheckReport): Line[] {
  const v = r.verdict;
  const out: Line[] = [
    { t: 'text', v: 'BLANKCHECK', cls: 'center title' },
    { t: 'text', v: 'PUBLIC RECORD RECEIPT', cls: 'center dim' },
    { t: 'rule' },
    { t: 'kv', k: 'JOB', v: short(r.job, 8, 6) },
    { t: 'kv', k: 'CHECKED', v: fmtUtc(r.checkedAt).toUpperCase() },
    { t: 'kv', k: 'SOURCE', v: v.source === 'chain+ipfs' ? 'SOLANA + IPFS' : 'NOSANA INDEX ONLY', ...(v.source === 'chain+ipfs' ? {} : { cls: 'is-notshown' }) },
    { t: 'rule' },
  ];
  const nothing = v.code === 'BLANK' || v.code === 'UNDELIVERED' || v.code === 'LOST';
  const status = (v.claimedStatus ?? '').toUpperCase();

  if (v.code === 'NOT_FOUND') {
    out.push({ t: 'text', v: 'NO SUCH JOB', cls: 'big' });
  } else if (v.code === 'RUNNING') {
    out.push({ t: 'text', v: 'STILL RUNNING', cls: 'big' });
  } else if (v.code === 'NO_RESULT' || v.code === 'STOPPED') {
    out.push({ t: 'text', v: v.code === 'STOPPED' ? 'STOPPED' : 'ENDED', cls: 'big' });
    out.push({ t: 'blank' });
    out.push({ t: 'text', v: 'NO RESULT WAS EVER RECORDED', cls: 'center is-notshown' });
    if (r.proof.ended) out.push({ t: 'text', v: r.proof.ended.by === 'deployer' ? 'STOPPED BY DEPLOYER' : 'ENDED BY ANOTHER ACCOUNT', cls: 'center dim' });
  } else if (nothing) {
    // The point of the whole site: one word, then empty paper.
    out.push({ t: 'text', v: status || 'SUCCESS', cls: 'big' });
    out.push({ t: 'blank' });
    if (v.code !== 'BLANK' && v.errors[0]) out.push({ t: 'text', v: `NOTE: ${v.errors[0].slice(0, 90)}`, cls: 'wrap dim' });
    if (r.proof.ended) out.push({ t: 'text', v: r.proof.ended.by === 'deployer' ? 'STOPPED BY DEPLOYER' : 'ENDED BY ANOTHER ACCOUNT', cls: 'center dim' });
  } else {
    out.push({ t: 'kv', k: 'NOSANA SAYS', v: status || '—' });
    out.push({ t: 'rule' });
    if (v.exitCodes.length === 0) out.push({ t: 'text', v: 'NO STEPS LISTED', cls: 'center is-notshown' });
    v.exitCodes.slice(0, 12).forEach((c, i) =>
      out.push({ t: 'kv', k: `STEP ${i + 1}`, v: c === null ? 'NO EXIT CODE' : `EXIT ${c}`, cls: c === 0 ? 'is-shown' : 'is-notshown' }));
    if (v.exitCodes.length > 12) out.push({ t: 'text', v: `+ ${v.exitCodes.length - 12} MORE STEPS`, cls: 'center dim' });
    if (v.stopReason) out.push({ t: 'text', v: `STOP: ${v.stopReason.kind.toUpperCase().replace('-', ' ')}`, cls: 'center dim' });
    else if (r.proof.ended) out.push({ t: 'text', v: r.proof.ended.by === 'deployer' ? 'STOPPED BY DEPLOYER' : 'ENDED BY ANOTHER ACCOUNT', cls: 'center dim' });
  }

  if (r.proof.resultCid || r.proof.finishTx) {
    out.push({ t: 'rule' });
    if (r.proof.finishTx) out.push({ t: 'kv', k: 'FINISH TX', v: short(r.proof.finishTx.signature, 6, 6) });
    if (r.proof.resultCid) out.push({ t: 'kv', k: 'RESULT CID', v: short(r.proof.resultCid, 6, 6) });
    if (r.proof.resultCid) {
      const m = r.proof.bytesMatch;
      out.push({ t: 'kv', k: 'BYTES = CID', v: m === true ? 'YES' : m === false ? 'NO' : 'NOT CHECKED', cls: m === true ? 'is-shown' : 'is-notshown' });
    }
  }
  out.push({ t: 'rule' });
  return out;
}

function lineEl(l: Line): HTMLElement {
  if (l.t === 'rule') return h('div', { class: 'rl rule' });
  if (l.t === 'blank') return h('div', { class: 'blank-strip' });
  if (l.t === 'text') return h('div', { class: `rl ${l.cls ?? ''}` }, h('span', {}, l.v));
  return h('div', { class: `rl ${l.cls ?? ''}` }, h('span', {}, l.k), h('span', {}, l.v));
}

let printId = 0;

/** While checking: print progress lines as each step starts. */
export function startPrinting(el: HTMLElement, job: string) {
  printId++;
  el.replaceChildren(
    lineEl({ t: 'text', v: 'BLANKCHECK', cls: 'center title' }),
    lineEl({ t: 'text', v: 'PUBLIC RECORD RECEIPT', cls: 'center dim' }),
    lineEl({ t: 'rule' }),
    lineEl({ t: 'kv', k: 'JOB', v: short(job, 8, 6) }),
    lineEl({ t: 'rule' }),
  );
  el.classList.remove('feed');
  el.style.setProperty('--fed', '100%');
  el.classList.add('printing');
  return {
    step(text: string) {
      el.querySelector('.pulse')?.classList.remove('pulse');
      const l = lineEl({ t: 'text', v: text });
      l.classList.add('in', 'pulse');
      el.append(l);
    },
  };
}

/** Print the finished receipt: paper feeds, lines appear, then the stamp lands. Resolves when done. */
export function printReceipt(el: HTMLElement, r: CheckReport): Promise<void> {
  const id = ++printId;
  const lines = linesFor(r);
  const v = r.verdict;
  const cut = isCutShort(v);
  const stamp = h('div', { class: `stamp ${cut ? 'is-notshown' : tone(v.code)}` }, cut ? 'Exit 0 · cut short' : STAMP[v.code]);
  el.classList.remove('printing', 'feed');
  el.replaceChildren(...lines.map(lineEl), stamp);

  if (reducedMotion()) {
    el.style.setProperty('--fed', '100%');
    return Promise.resolve();
  }
  // Feed the paper from the top, then reveal lines in order.
  const total = lines.length * LINE_MS + 500;
  el.style.setProperty('--fed', '0%');
  el.style.setProperty('--feed-ms', `${total}ms`);
  void el.offsetHeight;
  el.classList.add('feed');
  el.style.setProperty('--fed', '100%');
  [...el.querySelectorAll<HTMLElement>('.rl')].forEach((n, i) => { n.style.animationDelay = `${i * LINE_MS}ms`; n.classList.add('in'); });
  stamp.style.animationDelay = `${total - 150}ms`;
  stamp.classList.add('in');
  void id;
  return new Promise((res) => setTimeout(res, total + 300));
}
