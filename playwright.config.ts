import { defineConfig, devices } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Browser tests against the real server on the fake runner (no model), plus one spec against the demo build.
 * The config is loaded by the runner and by each worker, so the data folder is made once and shared through the environment.
 */
process.env.BYTERY_E2E_DATA ??= mkdtempSync(join(tmpdir(), 'bytery-e2e-data-'));
const PORT = 4430, DEMO_PORT = 4431;

export default defineConfig({
  testDir: 'e2e',
  // One server, one database: the specs run in file order, one at a time.
  workers: 1,
  fullyParallel: false,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: [
    {
      command: 'npm run build -w @bytery/web && node apps/server/src/index.ts',
      url: `http://127.0.0.1:${PORT}/api/health`,
      env: { BYTERY_RUNNER: 'fake', BYTERY_FAKE_DELAY: '250', BYTERY_DATA: process.env.BYTERY_E2E_DATA, BYTERY_PORT: String(PORT) },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `npm run build:demo -w @bytery/web && npm exec -w @bytery/web -- vite preview --outDir dist-demo --port ${DEMO_PORT} --strictPort --host 127.0.0.1`,
      url: `http://127.0.0.1:${DEMO_PORT}/`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
