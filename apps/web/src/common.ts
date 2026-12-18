import '@fontsource-variable/inter';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/800.css';
import './style.css';
import type { CheckOptions, VerdictCode } from '@blankcheck/core';

/**
 * Where the browser reads from. Solana goes through our own /api/rpc; everything else is direct.
 * trustless-gateway.link is left out here (the CLI keeps it): it often answers 525/526, and browsers
 * log every failed third-party response to the console.
 */
export const CHECK_OPTIONS: CheckOptions = { rpc: '/api/rpc', timeoutMs: 15_000, retries: 1, gateways: ['https://gateway.pinata.cloud', 'https://ipfs.filebase.io'] };

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

type Child = Node | string | null | undefined | false;
/** Build an element. Text always goes in as text, never as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | boolean | undefined> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') el.className = String(v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids) if (k !== null && k !== undefined && k !== false) el.append(typeof k === 'string' ? document.createTextNode(k) : k);
  return el;
}

export const short = (s: string, head = 6, tail = 4) => (s.length > head + tail + 1 ? `${s.slice(0, head)}…${s.slice(-tail)}` : s);
export const fmtInt = (n: number) => n.toLocaleString('en-GB');
export const pct = (n: number, d: number) => (d === 0 ? '0%' : `${(Math.round((n / d) * 1000) / 10).toFixed(1)}%`);
export function fmtUtc(iso: string | number): string {
  const d = typeof iso === 'number' ? new Date(iso * 1000) : new Date(iso);
  return `${d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hour12: false })} UTC`;
}

const SHOWN: VerdictCode[] = ['EXIT_0'];
const NOT_SHOWN: VerdictCode[] = ['BLANK', 'UNDELIVERED', 'LOST', 'NO_RESULT'];
/** Colour class for a verdict. Always paired with words. */
export const tone = (c: VerdictCode | string): 'is-shown' | 'is-notshown' | 'is-other' =>
  SHOWN.includes(c as VerdictCode) ? 'is-shown' : NOT_SHOWN.includes(c as VerdictCode) ? 'is-notshown' : 'is-other';

export const STAMP: Record<VerdictCode, string> = {
  EXIT_0: 'Clean exit',
  NONZERO: 'Exit not 0',
  BLANK: 'Nothing shown',
  UNDELIVERED: 'Never delivered',
  LOST: 'Result lost',
  FAILED: 'Failed',
  NO_RESULT: 'No result',
  UNCLEAR: "Can't tell",
  NOT_FOUND: 'Not found',
  RUNNING: 'Still going',
  STOPPED: 'Stopped',
  UNREADABLE: "Can't open",
  MISMATCH: "Doesn't match",
};
