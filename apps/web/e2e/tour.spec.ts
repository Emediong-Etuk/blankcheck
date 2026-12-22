import { expect, test } from '@playwright/test';
import { replay } from './replay.js';

test('?tour=1 starts the tour, it runs a real check, and closing it cleans the URL', async ({ page }) => {
  await replay(page);
  await page.goto('/?tour=1');
  const card = page.getByRole('dialog');
  await expect(card).toBeVisible();
  await expect(card.locator('h2')).toHaveText('Paste any Nosana job');
  await card.getByRole('button', { name: 'Next' }).click();
  await expect(card.locator('h2')).toHaveText('The receipt');
  await expect(page.locator('#receipt .stamp')).toHaveText('Nothing shown');
  await expect(card.getByRole('button', { name: 'Next' })).toBeEnabled();
  await page.keyboard.press('ArrowRight');
  await expect(card.locator('h2')).toHaveText('“Says” against “shows”');
  await page.keyboard.press('ArrowRight');
  await expect(card.locator('h2')).toHaveText('Check the proof yourself');
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  // The URL no longer asks for the tour, so a reload stays closed. (An explicit ?tour=1 always
  // starts it again: e2e/review3.spec.ts.)
  await expect(page).not.toHaveURL(/tour=1/);
  await page.reload();
  await page.waitForTimeout(500);
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('the tour can be skipped, and restarted from the button', async ({ page }) => {
  await replay(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Show me around' }).click();
  const card = page.getByRole('dialog');
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Skip' }).click();
  await expect(card).toBeHidden();
  await page.getByRole('button', { name: 'Show me around' }).click();
  await expect(card).toBeVisible();
});

test('the tour card stays on screen at every step', async ({ page }) => {
  await replay(page);
  await page.goto('/?tour=1');
  const card = page.getByRole('dialog');
  for (let i = 0; i < 5; i++) {
    await expect(card.getByRole('button', { name: /Next|Open the Network page/ })).toBeEnabled();
    // The card glides into place; wait for it to settle on screen.
    const vp = page.viewportSize()!;
    await expect.poll(async () => {
      const b = (await card.boundingBox())!;
      return b.x >= 0 && b.y >= 0 && b.x + b.width <= vp.width + 1 && b.y + b.height <= vp.height + 1;
    }, { timeout: 5000 }).toBe(true);
    await card.getByRole('button', { name: /Next|Open the Network page/ }).click();
  }
  await expect(card).toBeHidden();
});
