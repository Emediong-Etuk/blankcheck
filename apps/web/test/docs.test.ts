import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const readme = readFileSync(new URL('../../../README.md', import.meta.url), 'utf8');
const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');

describe('README and headers', () => {
  it('7. the live site and the tour link are at the top of the README', () => {
    const top = readme.split('\n').slice(0, 8).join('\n');
    expect(top).toContain('https://blankcheck.emedionggregory12.workers.dev');
    expect(top).toContain('https://blankcheck.emedionggregory12.workers.dev/?tour=1');
  });
  it('3. the README says what runs in the browser and what the relay does', () => {
    expect(readme).toMatch(/In your browser/);
    expect(readme).toMatch(/relay/);
    expect(readme).not.toMatch(/Everything is checked in your browser/i);
  });
  it('6. the Permissions-Policy names only features browsers know (no interest-cohort)', () => {
    expect(headers).not.toContain('interest-cohort');
  });
});
