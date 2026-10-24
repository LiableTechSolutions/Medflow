import { defineConfig } from '@playwright/test'

/**
 * UI tests: real browser, real screens, real API. Start the backend first (see README), then `npm run test:ui`.
 * The Vite dev server is started automatically if it is not already running.
 */
export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1, // tests share the demo database
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'e2e-report' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5174',
    channel: 'msedge', // uses the Microsoft Edge installed on this machine — no browser download
    headless: true,
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  // With E2E_BASE_URL set, the tests use that (already running) web app instead of starting Vite on 5174.
  webServer: process.env.E2E_BASE_URL ? undefined : {
    command: 'npx vite --port 5174 --strictPort',
    url: 'http://localhost:5174',
    reuseExistingServer: true,
    timeout: 60_000,
  },
})
