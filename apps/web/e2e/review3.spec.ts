// Third live-site review (22 Dec): explicit ?tour=1 always starts; no layout shift when the script is late.
import { expect, test } from '@playwright/test';
import { replay } from './replay.js';

test('?tour=1 starts the tour again after it was finished', async ({ page }) => {
  // A browser that finished the tour under the old code still has this key: it must not matter.
  await page.addInitScript(() => { try { localStorage.setItem('blankcheck-tour-done', '1'); } catch { /* */ } });
  await replay(page);
  await page.goto('/?tour=1');
  const card = page.getByRole('dialog');
  for (let i = 0; i < 4; i++) {
    await expect(card.locator('[data-act=next]')).toBeEnabled();
    await card.locator('[data-act=next]').click();
  }
  await card.getByRole('button', { name: 'Open the Network page' }).click();
  await expect(page).toHaveURL(/\/network\/$/);
  await page.goto('/?tour=1');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').locator('.tour-count')).toHaveText('1 of 5');
  // Ending it cleans the URL, so a reload does not reopen it.
  await page.getByRole('dialog').getByRole('button', { name: 'Skip' }).click();
  await expect(page).not.toHaveURL(/tour=1/);
  await page.reload();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('"How it checks" stays put when the script arrives late (the demo receipt\'s space is reserved)', async ({ page }) => {
  // PageSpeed's desktop window; the section starts just inside the first screen there.
  if (page.viewportSize()!.width >= 1000) await page.setViewportSize({ width: 1350, height: 940 });
  await replay(page);
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  await page.route(/\/assets\/.*\.js$/, async (r) => { await held; await r.continue(); });
  await page.goto('/', { waitUntil: 'commit' });
  await page.locator('.explain').waitFor();
  await page.waitForTimeout(300);
  // Layout position (offsetTop), not the painted one: the page's fade-in moves main by a 6 px
  // transform, which is not a layout shift.
  const top = (e: Element) => { let y = 0; for (let n: HTMLElement | null = e as HTMLElement; n; n = n.offsetParent as HTMLElement | null) y += n.offsetTop; return y; };
  const before = await page.locator('.explain').evaluate(top);
  release();
  await page.locator('#demo-receipt').scrollIntoViewIfNeeded();
  await expect(page.locator('#demo-receipt .stamp')).toBeVisible();
  const after = await page.locator('.explain').evaluate(top);
  expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
  // The printed receipt still fits the reserved height (if its content grows, update the CSS).
  // Natural height, without the reservation (the rotated stamp may poke past the paper; that's fine).
  const fits = await page.locator("#demo-receipt").evaluate((e: HTMLElement) => {
    const reserved = parseFloat(getComputedStyle(e).minHeight);
    e.style.minHeight = '0'; const natural = e.offsetHeight; e.style.minHeight = '';
    return natural <= reserved + 1;
  });
  expect(fits).toBe(true);
});
