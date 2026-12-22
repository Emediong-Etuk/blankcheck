// The two fixes from the second live-site review (22 Dec).
import { expect, test } from '@playwright/test';
import { replay } from './replay.js';

test.describe('1. the tour never makes the page scroll sideways', () => {
  // Headless Chromium hides scrollbars; a styled scrollbar takes real width, as on Windows and Linux
  // desktops. That width is what pushed the card past the edge. bypassCSP lets the test add the style.
  test.use({ bypassCSP: true });

  test('every step stays inside the page, with its buttons on one line', async ({ page, browserName }) => {
    await replay(page);
    await page.goto('/?tour=1');
    if (browserName !== 'firefox') {
      await page.addStyleTag({ content: '::-webkit-scrollbar { width: 15px; height: 15px; } ::-webkit-scrollbar-thumb { background: #999; }' });
    }
    const card = page.getByRole('dialog');
    for (let step = 1; step <= 5; step++) {
      if (step > 1) {
        await expect(card.locator('[data-act=next]')).toBeEnabled();
        await card.locator('[data-act=next]').click();
      }
      await expect(card.locator('.tour-count')).toHaveText(`${step} of 5`);
      await expect(card.locator('[data-act=next]')).toBeEnabled();
      await expect.poll(async () => page.evaluate(() => {
        const d = document.documentElement;
        const c = document.querySelector('.tour-card')!.getBoundingClientRect();
        const lines = [...document.querySelectorAll<HTMLElement>('.tour-card button')].every((b) => b.offsetHeight <= 48);
        return d.scrollWidth <= d.clientWidth && c.left >= 0 && c.right <= d.clientWidth && lines;
      }), { message: `step ${step}`, timeout: 5000 }).toBe(true);
    }
    await expect(card.locator('[data-act=next]')).toHaveText('Open the Network page');
  });

  test('a stamp slamming in never widens the page (found while testing the tour)', async ({ page }) => {
    await replay(page);
    await page.goto('/?job=4nfxSNr6NzMs8zHT6NpH5VGm8SednvF1CUPmkPh2CXZC');
    await page.locator('#demo-receipt').scrollIntoViewIfNeeded();
    // Sample every frame while both stamps animate in.
    const widest = await page.evaluate(() => new Promise<number>((done) => {
      let max = 0; const t0 = performance.now();
      const f = () => { max = Math.max(max, document.documentElement.scrollWidth - document.documentElement.clientWidth); if (performance.now() - t0 < 4000) requestAnimationFrame(f); else done(max); };
      requestAnimationFrame(f);
    }));
    expect(widest).toBe(0);
  });
});

test('1. the tour card glides without layout shift', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Layout-shift timing is a Chromium API');
  await replay(page);
  await page.addInitScript(() => {
    const w = window as unknown as { __cls: number };
    w.__cls = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!e.hadRecentInput) w.__cls += e.value; })
      .observe({ type: 'layout-shift', buffered: true });
  });
  await page.goto('/?tour=1');
  const next = page.getByRole('dialog').locator('[data-act=next]');
  // The first placement, with no click involved: this is where the old top/left glide showed (0.118).
  await expect(next).toBeEnabled();
  await page.waitForTimeout(1200);
  expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls), 'first placement').toBeLessThan(0.05);
  // Step 2 runs a real check and the result appears on the page; when that takes longer than
  // Chrome's 500 ms input window it counts as a shift too. Measure the glide only: start counting
  // once that check is done.
  await next.click();
  await expect(page.locator('#receipt .stamp')).toBeVisible();
  await expect(next).toBeEnabled();
  await page.waitForTimeout(800);
  await page.evaluate(() => { (window as unknown as { __cls: number }).__cls = 0; });
  for (let i = 0; i < 3; i++) { await expect(next).toBeEnabled(); await next.click(); }
  await expect(next).toHaveText('Open the Network page');
  await page.waitForTimeout(1000);
  // Glides between steps 3 to 5 (shifts within 500 ms of a click are excluded by Chrome).
  expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThan(0.1);
});

test('2. the fonts loading do not move the page (layout shift under 0.1)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Layout-shift timing is a Chromium API');
  const warnings: string[] = [];
  page.on('console', (m) => { if (m.type() === 'warning' || m.type() === 'error') warnings.push(m.text()); });
  await replay(page);
  // A slow phone: the fonts arrive 1.5 s after the page.
  await page.route(/\.woff2$/, async (r) => { await new Promise((s) => setTimeout(s, 1500)); await r.continue(); });
  await page.addInitScript(() => {
    const w = window as unknown as { __cls: number };
    w.__cls = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!e.hadRecentInput) w.__cls += e.value; })
      .observe({ type: 'layout-shift', buffered: true });
  });
  for (const path of ['/', '/network/']) {
    await page.goto(path);
    await page.waitForFunction(() => document.fonts.check('400 16px "Inter Variable"') && document.fonts.check('500 16px "JetBrains Mono"'), null, { timeout: 10_000 });
    const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
    expect(cls, `layout shift on ${path}`).toBeLessThan(0.1);
  }
  expect(warnings).toEqual([]);
});
