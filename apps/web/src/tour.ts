import type { CheckReport } from '@blankcheck/core';
import { h, reducedMotion } from './common.js';

const DONE_KEY = 'blankcheck-tour-done';
const BLANK_EXAMPLE = '4nfxSNr6NzMs8zHT6NpH5VGm8SednvF1CUPmkPh2CXZC';

interface Step { target: string; title: string; text: string; before?: () => Promise<unknown> }

export function initTour(check: (job: string, o?: { scroll?: boolean }) => Promise<CheckReport | null>) {
  const steps: Step[] = [
    { target: '#check-form', title: 'Paste any Nosana job', text: 'An address or an explorer link both work. No wallet, no sign-up. Let’s check a real job that Nosana marked “success”.' },
    {
      target: '#receipt', title: 'The receipt', text: 'BlankCheck reads the job’s public record and prints what it finds. This one says SUCCESS, and then the paper is empty: nothing that ran is shown.',
      before: async () => { if (!document.querySelector('#receipt .stamp')) await check(BLANK_EXAMPLE, { scroll: false }); },
    },
    { target: '.vs-panel', title: '“Says” against “shows”', text: 'On the left, the status Nosana reports. On the right, what the public record actually contains. Private jobs look blank by design, so this is never an accusation.' },
    { target: '.proof-panel', title: 'Check the proof yourself', text: 'Every line links to its public source: the finishing transaction on Solana and the result file on IPFS. The bytes were hashed in your own browser.' },
    { target: 'nav a[href="/network/"]', title: 'The whole network', text: 'See how often this happens across 10,000 completed jobs, and re-check a sample of them in your browser. The last button opens the Network page.' },
  ];

  let i = 0;
  let spot: HTMLDivElement | null = null;
  let card: HTMLDivElement | null = null;
  let lastFocus: HTMLElement | null = null;

  const place = () => {
    if (!spot || !card) return;
    const t = document.querySelector<HTMLElement>(steps[i]!.target);
    if (!t) return;
    // Page coordinates (position: absolute), so the spotlight scrolls with the page and needs no
    // scroll handler (Firefox warns about scroll-linked positioning).
    const r = t.getBoundingClientRect();
    const sx = scrollX, sy = scrollY;
    // clientWidth leaves out the scrollbar; innerWidth includes it, which let the card overflow.
    const vw = document.documentElement.clientWidth, vh = innerHeight;
    const pad = 8;
    // Keep the spotlight inside the page too, so it never makes the page scroll sideways.
    const sl = Math.max(0, r.left - pad), sr = Math.min(vw, r.right + pad);
    // Moved with transform, not top/left: a transform glide is not a layout shift (CLS).
    spot.style.transform = `translate(${sl + sx}px, ${r.top + sy - pad}px)`;
    spot.style.width = `${Math.max(0, sr - sl)}px`; spot.style.height = `${Math.min(r.height, vh - 40) + pad * 2}px`;
    const cw = card.offsetWidth, ch = card.offsetHeight;
    let top = r.bottom + 16;
    if (top + ch > vh - 8) top = Math.max(8, r.top - ch - 16);
    if (top < 8 || vw < 560) top = vh - ch - 12;
    const left = Math.max(8, Math.min(r.left, vw - cw - 8));
    card.style.transform = `translate(${left + sx}px, ${top + sy}px)`;
  };

  async function show(n: number) {
    i = n;
    const s = steps[i]!;
    if (!card) return;
    card.querySelector('h2')!.textContent = s.title;
    card.querySelector('p')!.textContent = s.text;
    card.querySelector('.tour-count')!.textContent = `${i + 1} of ${steps.length}`;
    (card.querySelector('[data-act=back]') as HTMLButtonElement).disabled = i === 0;
    const next = card.querySelector('[data-act=next]') as HTMLButtonElement;
    const label = i === steps.length - 1 ? 'Open the Network page' : 'Next';
    next.textContent = label;
    next.classList.toggle('wide', i === steps.length - 1);
    if (s.before) { next.disabled = true; next.textContent = 'Checking…'; await s.before(); next.disabled = false; next.textContent = label; }
    if (!card) return;
    const t = document.querySelector<HTMLElement>(s.target);
    t?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    place();
    // Place again once the page has stopped moving (scroll position unchanged for 4 frames).
    let lastY = NaN, still = 0;
    const t0 = performance.now();
    const watch = () => {
      if (!card) return;
      still = scrollY === lastY ? still + 1 : 0;
      lastY = scrollY;
      if (still >= 4 || performance.now() - t0 > 2000) place(); else requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
    next.focus();
  }

  function close() {
    spot?.remove(); card?.remove(); spot = null; card = null;
    try { localStorage.setItem(DONE_KEY, '1'); } catch { /* private mode */ }
    removeEventListener('resize', place);
    document.removeEventListener('keydown', onKey, true);
    const u = new URL(location.href); if (u.searchParams.has('tour')) { u.searchParams.delete('tour'); history.replaceState(null, '', u); }
    lastFocus?.focus();
  }

  function onKey(e: KeyboardEvent) {
    if (!card) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowRight' && i < steps.length - 1) { e.preventDefault(); void show(i + 1); }
    else if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); void show(i - 1); }
    else if (e.key === 'Tab') {
      const f = [...card.querySelectorAll<HTMLElement>('button:not([disabled])')];
      const first = f[0]!, last = f[f.length - 1]!;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!card.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    }
  }

  function start() {
    if (card) return;
    lastFocus = document.activeElement as HTMLElement | null;
    spot = h('div', { class: 'tour-spot', 'aria-hidden': 'true' });
    card = h('div', { class: 'tour-card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tour-title', 'aria-describedby': 'tour-text' },
      h('h2', { id: 'tour-title' }), h('p', { id: 'tour-text' }),
      h('div', { class: 'tour-nav' },
        h('span', { class: 'tour-count' }),
        h('button', { type: 'button', 'data-act': 'skip' }, 'Skip'),
        h('button', { type: 'button', 'data-act': 'back' }, 'Back'),
        h('button', { type: 'button', class: 'primary', 'data-act': 'next' }, 'Next')));
    card.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest('button')?.dataset.act;
      if (act === 'skip') close();
      else if (act === 'back' && i > 0) void show(i - 1);
      else if (act === 'next') { if (i === steps.length - 1) { close(); location.assign('/network/'); } else void show(i + 1); }
    });
    document.body.append(spot, card);
    addEventListener('resize', place);
    document.addEventListener('keydown', onKey, true);
    void show(0);
  }

  document.getElementById('tour-start')?.addEventListener('click', start);
  let done = false;
  try { done = localStorage.getItem(DONE_KEY) === '1'; } catch { /* private mode */ }
  if (new URLSearchParams(location.search).get('tour') === '1' && !done) start();
}
