import { expect, test } from '@playwright/test';
import { replay } from './replay.js';

test('?tour=1 starts the tour, it runs a real check, and it stays closed', async ({ page }) => {
  await replay(page);
  await page.goto('/?tour=1');
  const card = page.getByRole('dialog');
  await expect(card).toBeVisible();
  await expect(card.locator('h2')).toHaveText('Paste any Nosana job');
  await card.getByRole('button', { name: 'Next' }).click();
  await expect(card.locator('h2')).toHaveText('The receipt');
  await expect(page.locator('.stamp')).toHaveText('Nothing shown');
  await expect(card.getByRole('button', { name: 'Next' })).toBeEnabled();
  await page.keyboard.press('ArrowRight');
  await expect(card.locator('h2')).toHaveText('“Says” against “shows”');
  await page.keyboard.press('ArrowRight');
  await expect(card.locator('h2')).toHaveText('Check the proof yourself');
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  await page.goto('/?tour=1');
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
    await expect(card.getByRole('button', { name: /Next|Done/ })).toBeEnabled();
    await page.waitForTimeout(600);
    const b = (await card.boundingBox())!;
    const vp = page.viewportSize()!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(vp.width + 1);
    expect(b.y + b.height).toBeLessThanOrEqual(vp.height + 1);
    await card.getByRole('button', { name: /Next|Done/ }).click();
  }
  await expect(card).toBeHidden();
});
