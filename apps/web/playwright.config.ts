import { defineConfig, devices } from '@playwright/test';

const widths = [360, 768, 1440];
const engines = [
  ['chromium', devices['Desktop Chrome']],
  ['firefox', devices['Desktop Firefox']],
  ['webkit', devices['Desktop Safari']],
] as const;

export default defineConfig({
  testDir: 'e2e',
  timeout: 45_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:4173', trace: 'retain-on-failure' },
  webServer: { command: 'npx vite build && npx vite preview --host 127.0.0.1 --port 4173 --strictPort', url: 'http://127.0.0.1:4173', reuseExistingServer: !process.env.CI, timeout: 120_000 },
  projects: engines.flatMap(([name, dev]) => widths.map((w) => ({
    name: `${name}-${w}`,
    // Headless Firefox starts slowly on Windows under parallel load; the check itself takes under a second.
    ...(name === 'firefox' ? { timeout: 90_000 } : {}),
    use: { ...dev, viewport: { width: w, height: w === 360 ? 740 : 900 }, ...(w === 360 && name !== 'firefox' ? { isMobile: true, hasTouch: true } : {}) },
  }))),
});
