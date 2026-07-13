import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page, test } from '@playwright/test';
import { PerspectiveCamera, Quaternion, Vector3 } from 'three';

// P6 acceptance criterion (see the plan's Build order / Verification sections, "Polish +
// portability"): "...goldens added for ghost (valid/invalid), selection feedback, measurement
// chips, clipping cut, x-ray."
//
// Follows e2e/viewport.spec.ts's exact established pattern: `page.goto('/')` (baseURL already
// carries `?e2e=1`), `window.__shelves.ready()`/`frameSettled()` before every screenshot,
// `maxDiffPixelRatio: 0.01` (sized only to absorb antialiasing jitter, never cross-environment
// drift), and a deterministic fixed camera never moved by anything in this file.
//
// GOLDEN AUTHORITY: every golden in this file is NEW (no prior baseline existed before this task)
// - Playwright generates the baseline on first run, exactly as e2e/viewport.spec.ts's own header
// comment documents for its golden. Per this repo's documented golden policy (see that same header
// comment, and the plan's "Verification" -> "Visual regression" section), these baselines are only
// authoritative in the SAME pinned environment they were captured in:
//   - Playwright 1.61.1 / bundled Chromium (chromium-1228, Chrome for Testing 149.0.7827.55)
//   - Linux (Kali, kernel 6.12.38), headless, software/virtual GPU as provided by the
//     Playwright-managed browser binary
// Do not update these baselines from an arbitrary local machine - regenerate only in the same
// pinned environment (or the project's designated CI image), with
// `npx playwright test --config=e2e/playwright.config.ts e2e/viewport-p6.spec.ts --update-snapshots`.
// They are UNAUTHORITATIVE until reviewed in that pinned environment - expected for brand-new
// goldens, not a gap this task needed to close.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(__dirname, '../fixtures');
const FIXTURE_FILENAME = 'room-textured-e2e.glb';

// Matches scripts/make-fixtures.ts's ROOM_WIDTH/ROOM_DEPTH (see fixtures/manifest.json's `room`
// block) - the same verified-safe wall row every sibling spec places/measures against.
const ROOM_DEPTH = 3;

// Matches the fixed default camera (src/app/Viewport.tsx's Canvas `camera` prop), unmoved
// throughout this whole file - the same camera e2e/viewport.spec.ts's golden and every sibling
// spec is pinned to.
const CAMERA_POSITION = new Vector3(4, 3, 4);
const CAMERA_TARGET = new Vector3(0, 0, 0);
const CAMERA_FOV_DEG = 50;
const CAMERA_NEAR = 0.01;
const CAMERA_FAR = 1000;

interface NormalizationLike {
  upCorrection: 'none' | 'z-to-y';
  levelQuaternion?: [number, number, number, number];
  unitScale: number;
  floorY: number;
  centerXZ: [number, number];
}

/** Duplicated from every sibling spec (same rationale documented there). */
function localToWorld(local: Vector3, n: NormalizationLike): Vector3 {
  const upQuat = new Quaternion();
  if (n.upCorrection === 'z-to-y') upQuat.setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
  const levelQuat = n.levelQuaternion ? new Quaternion(...n.levelQuaternion) : new Quaternion();
  const combined = levelQuat.clone().multiply(upQuat);
  const scale = n.unitScale;
  const position = new Vector3(-scale * n.centerXZ[0], -scale * n.floorY, -scale * n.centerXZ[1]);
  return local.clone().applyQuaternion(combined).multiplyScalar(scale).add(position);
}

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

async function canvasRect(page: Page): Promise<Rect> {
  return page.evaluate(() => {
    const c = document.querySelector('canvas');
    if (!c) throw new Error('expected a <canvas> element');
    const r = c.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
}

function worldToClient(world: Vector3, rect: Rect): { x: number; y: number } {
  const camera = new PerspectiveCamera(
    CAMERA_FOV_DEG,
    rect.width / rect.height,
    CAMERA_NEAR,
    CAMERA_FAR,
  );
  camera.position.copy(CAMERA_POSITION);
  camera.lookAt(CAMERA_TARGET);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  const ndc = world.clone().project(camera);
  return {
    x: rect.left + ((ndc.x + 1) / 2) * rect.width,
    y: rect.top + ((1 - ndc.y) / 2) * rect.height,
  };
}

async function worldToClientOnPage(page: Page, world: Vector3): Promise<{ x: number; y: number }> {
  const rect = await canvasRect(page);
  return worldToClient(world, rect);
}

async function clickWorldPoint(page: Page, world: Vector3): Promise<void> {
  const { x, y } = await worldToClientOnPage(page, world);
  await page.mouse.click(x, y);
}

async function hoverWorldPoint(page: Page, world: Vector3): Promise<void> {
  const { x, y } = await worldToClientOnPage(page, world);
  await page.mouse.move(x, y);
}

async function getNormalization(page: Page): Promise<NormalizationLike> {
  // biome-ignore lint/suspicious/noExplicitAny: window.__shelves's snapshot type isn't visible here.
  const state: any = await page.evaluate(() => window.__shelves?.getState());
  return state.scan.normalization;
}

async function loadFixture(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(() => window.__shelves?.ready());
  await page.getByTestId('scan-file-input').setInputFiles(path.join(fixturesDir, FIXTURE_FILENAME));
  await page.evaluate(() => window.__shelves?.ready());
}

/** Arms the place tool with the given parametric def's catalog card, then closes the catalog
 * drawer (a second `tool-add` click just toggles `ui.catalogOpen`, per `ui/ToolRail.tsx` -
 * arming the placement itself is unaffected) so the 280px drawer panel never obscures the
 * viewport for the screenshot that follows. Deliberately does NOT click a world point - the
 * caller drives the ghost via a real hover instead. */
async function armParametricPlacement(page: Page, typeId: string): Promise<void> {
  await page.getByTestId('tool-add').click();
  await page.getByTestId(`catalog-card-${typeId}`).click();
  await page.getByTestId('tool-add').click(); // close the drawer, leaves the place tool armed

  // The drawer closes via a CSS transform slide (`-translate-x-full`, 150ms transition - see
  // ui/CatalogDrawer.tsx), never `display:none`/unmount, so `toBeHidden()` would never resolve
  // (the element keeps a non-empty, merely off-screen, bounding box) - confirmed by an earlier
  // version of this helper timing out here. `aria-hidden` flips synchronously with the click (it
  // mirrors the store's `catalogOpen` directly, no animation involved), and waiting for the
  // element's real bounding box to actually clear the 48px tool rail is a genuine, deterministic,
  // state-based wait for the slide animation to finish - not a sleep.
  await expect(page.getByTestId('catalog-drawer')).toHaveAttribute('aria-hidden', 'true');
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-testid="catalog-drawer"]');
    if (!el) return true;
    return el.getBoundingClientRect().right <= 48;
  });
}

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(String(err)));
  return errors;
}

test.describe('viewport goldens (P6)', () => {
  test('placement ghost: hovering a valid wall point shows the accent-tinted ghost', async ({
    page,
  }) => {
    const consoleErrors = trackConsoleErrors(page);
    await loadFixture(page);
    const normalization = await getNormalization(page);
    await armParametricPlacement(page, 'shelvingUnit');

    // A real hover (no click) over the same verified-safe wallZD row every sibling spec uses -
    // interaction/machines/place.ts's `pointer-move` path raycasts the scan and resolves a valid
    // wall ghost from this, no store fallback needed.
    await hoverWorldPoint(page, localToWorld(new Vector3(2.0, 1.0, ROOM_DEPTH), normalization));
    await page.evaluate(() => window.__shelves?.frameSettled());

    await expect(page).toHaveScreenshot('placement-ghost-valid.png', { maxDiffPixelRatio: 0.01 });

    expect(consoleErrors).toEqual([]);
  });

  // GAP FOUND (see this task's report): `interaction/machines/place.ts`'s `GhostPose.valid` is
  // hardcoded `true` on every real ghost the machine ever produces (`resolveGhost` only ever
  // returns `ghost: null` - hiding the ghost entirely - or `{ ..., valid: true }`; there is no
  // code path, collision check, or bounds check anywhere in the real app that ever sets
  // `valid: false`, confirmed by reading the full module and its test suite). `PlacementGhost.tsx`
  // fully implements the red-tinted-when-invalid rendering the plan's "Placement & manipulation"
  // section and CLAUDE.md's UI spec call for, but nothing in the shipped product can ever trigger
  // it - a real user cannot make this state happen. This golden therefore captures the render
  // layer's OWN response to `valid: false` by writing it directly into `transientStore` (the same
  // sanctioned store-fallback pattern this task's brief authorizes for the clipping tool, applied
  // here for the same reason: no real trigger exists yet), NOT a user-reachable interaction - see
  // this task's report for the full gap writeup, which should go to whoever owns extending
  // `place.ts`'s validity heuristic (interaction-engineer).
  test('placement ghost: an invalid pose shows the red-tinted ghost (render-layer-only - see gap note)', async ({
    page,
  }) => {
    const consoleErrors = trackConsoleErrors(page);
    await loadFixture(page);
    const normalization = await getNormalization(page);
    await armParametricPlacement(page, 'shelvingUnit');

    // First establish a REAL valid ghost via a genuine hover (mounts/positions the ghost group
    // correctly), then flip only its `valid` flag directly - isolates this golden to exactly the
    // one thing under test (PlacementGhost.tsx's material swap), matching this file's minimal-
    // deviation-from-real-interaction principle everywhere else a store fallback is used.
    await hoverWorldPoint(page, localToWorld(new Vector3(2.0, 1.0, ROOM_DEPTH), normalization));
    await page.evaluate(() => window.__shelves?.frameSettled());

    await page.evaluate(async () => {
      const { transientStore } = await import('/src/state/transient.ts');
      const ghost = transientStore.getState().placementGhost;
      if (!ghost) throw new Error('expected a real ghost pose from the hover above');
      transientStore.setState({ placementGhost: { ...ghost, valid: false } });
    });
    await page.evaluate(() => window.__shelves?.frameSettled());

    await expect(page).toHaveScreenshot('placement-ghost-invalid.png', { maxDiffPixelRatio: 0.01 });

    expect(consoleErrors).toEqual([]);
  });

  test('selection feedback: emissive highlight + footprint + dimension lines + clearance hints together', async ({
    page,
  }) => {
    const consoleErrors = trackConsoleErrors(page);
    await loadFixture(page);
    const normalization = await getNormalization(page);

    await page.getByTestId('tool-add').click();
    await page.getByTestId('catalog-card-shelvingUnit').click();
    await clickWorldPoint(page, localToWorld(new Vector3(2.0, 1.0, ROOM_DEPTH), normalization));
    await page.evaluate(() => window.__shelves?.frameSettled());

    // Placed flush against wallZD (interaction/machines/place.ts's wall pose pushes the object out
    // from the wall by half its depth, so it sits right at the surface) - well under
    // ClearanceHints.tsx's 1m threshold on that side, so the dashed line + distance chip renders
    // automatically, no extra setup needed. The object is auto-selected on placement
    // (state/store.ts's `addObject`), so DimensionLines/SelectionFootprint/the emissive highlight
    // are already showing too.
    await expect(page.getByTestId('inspector')).toBeVisible();

    await expect(page).toHaveScreenshot('selection-feedback.png', { maxDiffPixelRatio: 0.01 });

    expect(consoleErrors).toEqual([]);
  });

  test('measurement chips: an active measurement label showing both unit systems', async ({
    page,
  }) => {
    const consoleErrors = trackConsoleErrors(page);
    await loadFixture(page);
    const normalization = await getNormalization(page);

    // Same verified-safe wallZD span measure-calibrate.spec.ts establishes as its own ground
    // truth (local x in [0,4], y=1.0, z=ROOM_DEPTH).
    await page.getByTestId('tool-measure').click();
    await clickWorldPoint(page, localToWorld(new Vector3(0.5, 1.0, ROOM_DEPTH), normalization));
    await clickWorldPoint(page, localToWorld(new Vector3(3.5, 1.0, ROOM_DEPTH), normalization));
    await page.evaluate(() => window.__shelves?.frameSettled());
    await expect(page.getByTestId('measurement-row')).toHaveCount(1);

    // MeasurementLayer.tsx always renders both unit systems side by side (formatDual) regardless
    // of `prefs.unit` (see measure-calibrate.spec.ts's identical precedent/comment) - this is
    // already "both unit systems" at rest, no extra toggling needed for the golden.
    await expect(page).toHaveScreenshot('measurement-chips.png', { maxDiffPixelRatio: 0.01 });

    expect(consoleErrors).toEqual([]);
  });

  // UI GAP FOUND (see this task's report): `scene/ClippingTool.tsx` fully implements the P6
  // clipping tool's rendering (applies `prefs.clipping` as a global `THREE.Plane`, and exports a
  // ready-to-use `cutCeilingPreset()` convenience) and `state/store.ts` fully exposes
  // `setClipping`, but NOTHING in `ui/` ever calls either - no slider, no button, no menu entry.
  // Confirmed by grepping every file under `src/ui/` and `src/app/` for `setClipping`/
  // `cutCeilingPreset`/`ClippingTool`: zero references outside `state/store.ts` and
  // `scene/ClippingTool.tsx` itself. A real user cannot reach this tool at all today. Per this
  // task's brief, this is the same sanctioned store-fallback the clipping-tool note explicitly
  // authorizes (mirroring persistence.spec.ts's precedent for driving a store action with no UI
  // trigger yet) - used here ONLY to drive the golden, with the gap reported clearly rather than
  // silently worked around.
  test('clipping cut: an active clipping plane visibly cuts the scan, revealing its interior', async ({
    page,
  }) => {
    const consoleErrors = trackConsoleErrors(page);
    await loadFixture(page);

    // `cutCeilingPreset(scan)` was tried first here and DOES work correctly (confirmed directly:
    // it derives a plausible near-ceiling height and `setClipping` applies it), but from this
    // file's fixed default camera - looking down at the fixture's exterior corner from y=3, well
    // above the fixture's own 2.5m roomHeight, and this fixture has no separate ceiling mesh to
    // begin with (see measure-calibrate.spec.ts's GAP NOTE: floor + 4 walls only) - clipping away
    // only the top ~0.1m sliver the preset targets is visually indistinguishable from an unclipped
    // scan at pixel-diff level, which would make this golden meaningless as a regression guard.
    // A lower, more revealing plane (still the real `THREE.Plane`/`gl.clippingPlanes` mechanism
    // ClippingTool.tsx applies, just a different `position`) actually shows the cut this golden
    // exists to catch: it slices well below the wall tops, exposing the room's interior/floor to
    // this externally-positioned camera. Still driven via the same sanctioned `setClipping` store
    // fallback - see this task's report for the full UI-gap writeup (no real trigger exists for
    // either value).
    await page.evaluate(async () => {
      const { useStore } = await import('/src/state/store.ts');
      useStore.getState().setClipping({ axis: 'y', position: 1.0, enabled: true });
    });
    await page.evaluate(() => window.__shelves?.frameSettled());

    await expect(page).toHaveScreenshot('clipping-cut.png', { maxDiffPixelRatio: 0.01 });

    expect(consoleErrors).toEqual([]);
  });

  test('x-ray: the scan renders translucent via the real ToolRail button', async ({ page }) => {
    const consoleErrors = trackConsoleErrors(page);
    await loadFixture(page);

    // The real UI trigger (per app/shortcuts.ts's `T` key and ui/ToolRail.tsx's button, both wired
    // to the same `setXray` store action - e2e/shortcuts.spec.ts already covers the keyboard path
    // end-to-end, so this golden exercises the button specifically).
    await page.getByTestId('tool-xray').click();
    await page.evaluate(() => window.__shelves?.frameSettled());

    await expect(page).toHaveScreenshot('xray.png', { maxDiffPixelRatio: 0.01 });

    expect(consoleErrors).toEqual([]);
  });
});
