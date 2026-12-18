// One test per item of the 18 Dec live-site review.
import { expect, test } from '@playwright/test';
import { EXAMPLES, replay } from './replay.js';

const END_TX = '4f8D86iTgttPMJgEe34CxUtCHgiose2Aw6cPYzyDsyWEddK1H7yxJ1sDrc1qwPoYhznAuyZwGGPuX9yved3VWcPY';

test('1. the Network count-up never shows below 0 or above the final number', async ({ page }) => {
  await page.addInitScript(() => {
    const seen: string[] = ((window as unknown as { __seen: string[] }).__seen = []);
    new MutationObserver(() => {
      const el = document.getElementById('headline-pct');
      if (el?.textContent) seen.push(el.textContent);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await replay(page);
  await page.goto('/network/');
  await expect(page.locator('#headline-pct')).toHaveText('19.5%');
  const seen = await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen);
  const nums = seen.filter((t) => t.endsWith('%')).map((t) => Number.parseFloat(t));
  expect(nums.length).toBeGreaterThan(0);
  expect(nums.filter((n) => !(n >= 0 && n <= 19.5))).toEqual([]);
  expect(seen.some((t) => t.startsWith('-'))).toBe(false);
});

test('2. a job ended by its deployer says so, with the end transaction; verdict unchanged', async ({ page }) => {
  await replay(page);
  await page.goto(`/?job=${EXAMPLES.blank}`);
  await expect(page.locator('#receipt .stamp')).toHaveText('Nothing shown');
  const row = page.locator('.proof dt', { hasText: 'Stop reason' }).locator('xpath=following-sibling::dd[1]');
  await expect(row).toContainText('Stopped by the deployer');
  await expect(row.locator('a[data-ended]')).toHaveAttribute('href', `https://explorer.solana.com/tx/${END_TX}`);
  await expect(page.locator('#verdict-h')).toHaveText('Success, but nothing is shown');
  await expect(page.locator('.badge')).toContainText('Gate 1: not clean');
  await expect(page.locator('#receipt')).toContainText('STOPPED BY DEPLOYER');
});

test('3. the site says plainly what runs in the browser and what the relay does', async ({ page }) => {
  await replay(page);
  await page.goto('/');
  await expect(page.locator('#job-help')).toContainText('Solana data comes through our relay');
  await expect(page.locator('.where')).toContainText('In your browser:');
  await expect(page.locator('.where')).toContainText('Through our relay:');
  await expect(page.locator('.where')).toContainText('exactly two read-only requests');
  for (const path of ['/', '/network/']) {
    await page.goto(path);
    expect(await page.locator('body').innerText()).not.toMatch(/Everything is checked in your browser/i);
  }
});

test('4. a real blank job prints by itself: right of the box on desktop, below it on phones', async ({ page }) => {
  const hosts = await replay(page);
  await page.goto('/');
  const demo = page.locator('#demo-receipt');
  await expect(page.locator('#job')).toBeFocused();
  await demo.scrollIntoViewIfNeeded(); // on phones it prints once it scrolls into view
  await expect(demo.locator('.stamp')).toHaveText('Nothing shown');
  await expect(demo).toContainText('SUCCESS');
  await expect(page.locator('.demo-cap')).toContainText('A real job, recorded on 18 Dec 2026');
  const box = (await page.locator('#job').boundingBox())!;
  const d = (await demo.boundingBox())!;
  if (page.viewportSize()!.width >= 1000) {
    expect(d.x).toBeGreaterThan(box.x + box.width);
    expect(d.y).toBeLessThan(box.y + box.height);
  } else {
    expect(d.y).toBeGreaterThan(box.y + box.height);
  }
  expect(hosts.size).toBe(0); // printed from the saved record: no network
});

test('4. with reduced motion the demo receipt appears at once, with no animation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await replay(page);
  await page.goto('/');
  await page.locator('#demo-receipt').scrollIntoViewIfNeeded();
  await expect(page.locator('#demo-receipt .stamp')).toBeVisible();
  const running = await page.locator('#demo-receipt').evaluate((el) => el.getAnimations({ subtree: true }).length);
  expect(running).toBe(0);
});

test('5. the last tour step opens the Network page', async ({ page }) => {
  await replay(page);
  await page.goto('/?tour=1');
  const card = page.getByRole('dialog');
  for (let i = 0; i < 4; i++) {
    await expect(card.getByRole('button', { name: 'Next' })).toBeEnabled();
    await card.getByRole('button', { name: 'Next' }).click();
  }
  await card.getByRole('button', { name: 'Open the Network page' }).click();
  await expect(page).toHaveURL(/\/network\/$/);
  await expect(page.locator('#headline-pct')).toHaveText('19.5%');
});

test('6. no console errors or warnings while checking, with the real page headers', async ({ page }) => {
  const msgs: string[] = [];
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    // Firefox attributes some warnings to Playwright's own injected script ("debugger eval code"): not the site.
    if (m.text().includes('debugger eval code')) return;
    msgs.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => msgs.push(`pageerror: ${e.message}`));
  // Losing gateways hang, as slow real ones do, and are cancelled by the page once a winner is found.
  await replay(page, { unrecorded: 'hang' });
  for (const j of Object.values(EXAMPLES)) {
    await page.goto(`/?job=${j}`);
    await expect(page.locator('#receipt .stamp')).toBeVisible();
  }
  // Move between pages the way a visitor does, by clicking.
  await page.getByRole('link', { name: 'Network', exact: true }).click();
  await expect(page.locator('#headline-pct')).toHaveText('19.5%');
  await page.goto('/?tour=1');
  const card = page.getByRole('dialog');
  for (let i = 0; i < 4; i++) {
    await expect(card.getByRole('button', { name: 'Next' })).toBeEnabled();
    await card.getByRole('button', { name: 'Next' }).click();
    await page.evaluate(() => window.scrollBy(0, 300));
  }
  await page.waitForTimeout(500);
  expect(msgs).toEqual([]);
});
