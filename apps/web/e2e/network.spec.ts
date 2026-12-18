import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fixtures, replay } from './replay.js';

const snap = JSON.parse(readFileSync(new URL('../public/snapshot.json', import.meta.url), 'utf8'));
const scan = JSON.parse(readFileSync(new URL('../../../evidence/scans/scan-2026-12-18T12-05-34-240Z.json', import.meta.url), 'utf8')) as { rows: { deployer: string; host: string }[] };

test('shows the scan date clearly and the published figures', async ({ page }) => {
  await replay(page);
  await page.goto('/network/');
  await expect(page.locator('#dated')).toContainText('From a saved scan, not live');
  await expect(page.locator('#dated')).toContainText('18 Dec 2026');
  await expect(page.locator('#headline-sub')).toContainText('1,894 of 9,696');
  await expect(page.locator('#bars tbody tr')).toHaveCount(8);
  await page.getByRole('radio', { name: 'Without the biggest' }).check(); // during the count-up
  await page.waitForTimeout(1200);
  await expect(page.locator('#headline-pct')).toHaveText('62.7%');
  await expect(page.locator('#headline-sub')).toContainText('1,679 jobs from 50 accounts');
  await page.getByRole('radio', { name: 'Without the two biggest' }).check();
  await expect(page.locator('#headline-pct')).toHaveText('76.7%');
  await page.getByRole('radio', { name: 'All accounts' }).check();
  await expect(page.locator('#headline-pct')).toHaveText('19.5%');
});

test('never names a deployer or host', async ({ page }) => {
  await replay(page);
  await page.goto('/network/');
  await expect(page.locator('#headline-pct')).toHaveText('19.5%');
  const html = await page.content();
  const names = new Set(scan.rows.flatMap((r) => [r.deployer, r.host]));
  expect([...names].filter((n) => n && html.includes(n))).toEqual([]);
});

test('Check our count re-judges 10 jobs in the browser and shows the result', async ({ page }) => {
  // Use saved jobs whose scan verdict still holds, so every check can be replayed offline.
  const sample = fixtures.filter((f) => f.scanVerdict && f.scanVerdict === f.report.verdict.code).slice(0, 40).map((f) => [f.address, f.scanVerdict]);
  await replay(page, { override: (u) => (u.endsWith('/snapshot.json') ? { status: 200, body: JSON.stringify({ ...snap, sample }) } : undefined) });
  await page.route('**/snapshot.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...snap, sample }) }));
  await page.goto('/network/');
  await page.getByRole('button', { name: 'Check 10 random jobs' }).click();
  await expect(page.locator('#recount-status')).toHaveText('10 of 10 match the scan.', { timeout: 40_000 });
  await expect(page.locator('#recount-table tbody tr')).toHaveCount(10);
});

test('a broken snapshot shows nothing rather than wrong numbers', async ({ page }) => {
  await replay(page);
  await page.route('**/snapshot.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"v":2}' }));
  await page.goto('/network/');
  await expect(page.locator('#dated')).toContainText('not in the expected format');
  await expect(page.locator('#headline-pct')).toHaveText('–');
});

test('no serious accessibility issues', async ({ page }) => {
  test.slow();
  await replay(page);
  await page.goto('/network/');
  await expect(page.locator('#headline-pct')).toHaveText('19.5%');
  const a = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(a.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
});
