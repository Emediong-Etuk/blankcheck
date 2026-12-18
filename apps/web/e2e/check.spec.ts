import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { cspErrors, EXAMPLES, replay } from './replay.js';

const ALLOWED = new Set(['rpc', 'dashboard.k8s.prd.nos.ci', 'gateway.pinata.cloud', 'ipfs.filebase.io', 'nosana.mypinata.cloud']);

test('the cursor is already in the box', async ({ page }) => {
  await replay(page);
  await page.goto('/');
  await expect(page.locator('#job')).toBeFocused();
});

test('a clean exit prints a full receipt and passes', async ({ page }) => {
  const hosts = await replay(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'A clean exit' }).click();
  await expect(page.locator('#receipt .stamp')).toHaveText('Clean exit');
  await expect(page.locator('#verdict-h')).toHaveText('Shows a clean exit');
  await expect(page.locator('.proof-panel .yes')).toHaveText('Yes');
  await expect(page.locator('.badge')).toContainText('Gate 0: clean');
  await expect(page.locator('.badge')).toContainText('Checked against Solana and IPFS');
  await expect(page.locator('.share input')).toHaveValue(new RegExp(`\\?job=${EXAMPLES.clean}$`));
  expect([...hosts].filter((h) => !ALLOWED.has(h))).toEqual([]);
});

test('a blank result prints one word and empty paper', async ({ page }) => {
  await replay(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'A blank result' }).click();
  await expect(page.locator('#receipt .stamp')).toHaveText('Nothing shown');
  await expect(page.locator('#receipt .rl.big')).toHaveText('SUCCESS');
  await expect(page.locator('#receipt .blank-strip')).toBeVisible();
  await expect(page.locator('.vs .says-val')).toHaveText('“success”');
  await expect(page.locator('.badge')).toContainText('Gate 1: not clean');
});

test('a lost result says so, with the host note', async ({ page }) => {
  await replay(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'A lost result' }).click();
  await expect(page.locator('#receipt .stamp')).toHaveText('Result lost');
  await expect(page.locator('#verdict-h')).toHaveText('Success, but the result was lost');
});

test('a share link opens the same check', async ({ page }) => {
  await replay(page);
  await page.goto(`/?job=${EXAMPLES.blank}`);
  await expect(page.locator('#receipt .stamp')).toHaveText('Nothing shown');
  await expect(page.locator('#job')).toHaveValue(EXAMPLES.blank);
});

test('an explorer link with spaces works', async ({ page }) => {
  await replay(page);
  await page.goto('/');
  await page.locator('#job').fill(`   https://explorer.nosana.com/jobs/${EXAMPLES.clean}  `);
  await page.keyboard.press('Enter');
  await expect(page.locator('#receipt .stamp')).toHaveText('Clean exit');
});

test('bad input is explained and nothing is fetched', async ({ page }) => {
  const hosts = await replay(page);
  await page.goto('/');
  await page.locator('#job').fill('not a job');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText("doesn't look like a job address");
  await expect(page.locator('#job')).toHaveAttribute('aria-invalid', 'true');
  expect(hosts.size).toBe(0);
});

test('keyboard only: tab to an example and press Enter', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari does not tab to buttons by default');
  await replay(page);
  await page.goto('/');
  // From the box: the Check button, the "What runs where" link, then the first example.
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'A clean exit' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#receipt .stamp')).toHaveText('Clean exit');
});

test('Solana down: falls back to the index, labelled, and cannot pass', async ({ page }) => {
  await replay(page, { down: ['rpc'] });
  await page.goto(`/?job=${EXAMPLES.clean}`);
  await expect(page.locator('.badge')).toContainText("From Nosana's index only");
  await expect(page.locator('.badge')).toContainText('Gate 2');
  await expect(page.locator('.outage')).toBeVisible();
});

test('everything down: says so plainly', async ({ page }) => {
  await replay(page, { down: ['rpc', 'dashboard.k8s.prd.nos.ci'] });
  await page.goto(`/?job=${EXAMPLES.clean}`);
  await expect(page.locator('.outage')).toBeVisible();
  await expect(page.locator('.badge')).not.toContainText('Gate 0');
});

test('offline: says so instead of failing', async ({ page, context }) => {
  await replay(page);
  await page.goto('/');
  await context.setOffline(true);
  await page.getByRole('button', { name: 'A clean exit' }).click();
  await expect(page.getByText("You're offline", { exact: true })).toBeVisible();
  await context.setOffline(false);
});

test('hostile text in a job record is shown as text, never run', async ({ page }) => {
  const evil = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>\u001b[31m\u202e';
  await replay(page, {
    down: ['rpc'],
    override: (url) => {
      if (url.endsWith(`/jobs/${EXAMPLES.blank}`)) {
        return { status: 200, body: JSON.stringify({ address: EXAMPLES.blank, state: 2, ipfsResult: 'QmNLei78zWmzUdbeRB3CiUfAizWUrbeeZh5K1rhAQKCh51', jobResult: { status: evil, opStates: [], errors: [evil] } }) };
      }
      return undefined;
    },
  });
  await page.goto(`/?job=${EXAMPLES.blank}`);
  await expect(page.locator('.badge')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  expect(await page.locator('img[src=x]').count()).toBe(0);
});

test('no serious accessibility issues: home and a result', async ({ page }) => {
  test.slow(); // axe scans the page twice
  await replay(page);
  await page.goto('/');
  const a = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(a.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  await page.getByRole('button', { name: 'A blank result' }).click();
  await expect(page.locator('#receipt .stamp')).toBeVisible();
  await page.waitForTimeout(2500);
  const b = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(b.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
});

test('nothing overflows sideways', async ({ page }) => {
  await replay(page);
  await page.goto(`/?job=${EXAMPLES.clean}`);
  await expect(page.locator('#receipt .stamp')).toBeVisible();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over).toBeLessThanOrEqual(0);
});

test('runs under the strict Content Security Policy with no violations', async ({ page }) => {
  await replay(page);
  await page.goto('/?job=' + EXAMPLES.clean);
  await expect(page.locator('#receipt .stamp')).toHaveText('Clean exit');
  await page.goto('/network/');
  await expect(page.locator('#bars tbody tr')).toHaveCount(8);
  await page.goto('/?tour=1');
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(cspErrors).toEqual([]);
});
