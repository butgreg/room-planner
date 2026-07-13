import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

// Visual regression golden - WebGL viewport set (see plan "Verification" section).
//
// Goldens are only authoritative in a pinned environment. This golden's baseline
// (viewport.spec.ts-snapshots/) was captured with:
//   - Playwright 1.61.1 / bundled Chromium (chromium-1228, Chrome for Testing 149.0.7827.55)
//   - Linux (Kali, kernel 6.12.38), headless, software/virtual GPU as provided by the
//     Playwright-managed browser binary
// Do not update this baseline from an arbitrary local machine - regenerate it only in the
// same pinned environment (or the project's designated CI image), with
// `npx playwright test --config=e2e/playwright.config.ts --update-snapshots`.
// A different GPU/driver/OS can legitimately shift antialiasing/shading enough to fail this
// otherwise-correct test; `maxDiffPixelRatio` below is sized only to absorb antialiasing jitter,
// not cross-environment drift.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(__dirname, '../fixtures');

test('scan viewport golden: textured GLB at default camera framing', async ({ page }) => {
  await page.goto('/');
  await page
    .getByTestId('scan-file-input')
    .setInputFiles(path.join(fixturesDir, 'room-textured-e2e.glb'));
  await page.evaluate(() => window.__shelves?.ready());
  await page.evaluate(() => window.__shelves?.frameSettled());

  await expect(page).toHaveScreenshot('scan-textured-glb-default-camera.png', {
    maxDiffPixelRatio: 0.01,
  });
});
