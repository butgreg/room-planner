import os from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

/**
 * Dedicated port for the e2e dev server, separate from any developer's local `npm run dev`
 * (typically 5173) so this suite never collides with a session already running.
 */
const PORT = 5190;
const BASE_URL = `http://localhost:${PORT}/?e2e=1`;

export default defineConfig({
  testDir: '.',
  // Flakiness policy (see CLAUDE.md / plan "Verification"): retries: 0 so flakes surface as
  // failures rather than being masked, workers: 1 because parallel GPU contexts in one headless
  // Chromium are themselves a flake source for WebGL specs.
  retries: 0,
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      // Chromium-only, matching the app's desktop-first scope (see plan Dependencies section).
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    cwd: '..',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
    // See vite.config.ts's matching comment: some environments end up with a root-owned
    // node_modules/.vite/deps (from a prior process run as root), which a normal user can
    // neither read/write nor delete, and Vite's dep optimizer then fails outright (EACCES)
    // before the server ever comes up. Routing the e2e webServer's cache to the OS tmpdir
    // sidesteps that without touching anyone's real dependency cache or requiring sudo.
    env: {
      SHELVES_VITE_CACHE_DIR: path.join(os.tmpdir(), 'shelves-vite-e2e-cache'),
    },
  },
});
