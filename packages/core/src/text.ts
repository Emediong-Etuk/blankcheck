/**
 * Make untrusted text from a job record safe to show in a terminal, a page or an AI agent:
 * no control characters or escape sequences, no bidi overrides or invisible characters,
 * normalised Unicode, and a hard length cap.
 */
export function cleanText(input: unknown, max = 300): string {
  let s = typeof input === 'string' ? input : safeStringify(input);
  s = s.normalize('NFC');
  // ANSI/VT escape sequences, then every other control or format character.
  s = s.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '');
  s = s.replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  if ([...s].length > max) s = `${[...s].slice(0, max - 1).join('')}…`;
  return s;
}

function safeStringify(v: unknown): string {
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return '[unprintable]';
  }
}
