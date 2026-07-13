import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page, test } from '@playwright/test';
import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { formatLength } from '@/core/units';

// P2 acceptance criterion (see the plan's Build order / Verification sections):
//   "e2e: measure fixture doorway of known size, calibrate, re-measure - label text asserted
//    against ground truth within stated tolerance, both unit systems."
//
// GAP NOTE: the synthetic room fixture (scripts/make-fixtures.ts) is a closed box (floor + 4
// walls + an interior table) with no door opening baked in - there is no literal "doorway"
// feature to measure. Rather than change the fixture's geometry (which would perturb the
// byte-stable golden screenshot in viewport.spec.ts and every ingest-pipeline invariant test
// that pins exact triangle/vertex counts), this spec uses an exactly-known span on the
// fixture's existing geometry as the ground truth instead, per this task's explicit fallback:
// two analytically exact points on `wallZD` (the wall at local z = ROOM_DEPTH, which spans the
// fixture's full ROOM_WIDTH along local x - see manifest.json's `referenceDimensionMeters`).
// If a real doorway cutout is ever added to the fixture, this spec should switch to it.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(__dirname, '../fixtures');
const FIXTURE_FILENAME = 'room-textured-e2e.glb';

// Local (raw, pre-normalization) fixture-space coordinates, meters, Y-up - matches
// scripts/make-fixtures.ts's ROOM_WIDTH/ROOM_DEPTH exactly. Both points sit well inside
// wallZD's rectangle (local x in [0,4], y in [0,2.5], z = 3 fixed), comfortably clear of every
// other face - verified with a standalone occlusion-aware raycast against the fixture's exact
// geometry before picking these coordinates (see this spec's PR/task notes).
const LOCAL_A = new Vector3(0.05, 1.0, 3.0);
const LOCAL_B = new Vector3(3.95, 1.0, 3.0);
const GROUND_TRUTH_METERS = LOCAL_A.distanceTo(LOCAL_B); // exactly 3.9

const RAW_TOLERANCE_M = 0.003; // stored measurement endpoints, meters
const CALIBRATION_TOLERANCE_M = 0.01; // raw distance read back out of the calibrate dialog text

// Matches the fixed default camera (src/app/Viewport.tsx's Canvas `camera` prop +
// src/scene/CameraRig.tsx's CameraControls, which never repositions the camera on scan load -
// there is no auto-fit-to-scan yet). This is also the exact camera viewport.spec.ts's golden is
// pinned to.
const CAMERA_POSITION = new Vector3(4, 3, 4);
const CAMERA_TARGET = new Vector3(0, 0, 0);
const CAMERA_FOV_DEG = 50;
const CAMERA_NEAR = 0.01;
const CAMERA_FAR = 1000;

interface MeasurementLike {
  a: number[];
  b: number[];
}

interface NormalizationLike {
  upCorrection: 'none' | 'z-to-y';
  levelQuaternion?: [number, number, number, number];
  unitScale: number;
  floorY: number;
  centerXZ: [number, number];
}

/**
 * Mirrors src/scan/pipeline/ingest.ts's `applyNormalizationTransform` (a pure TRS computation
 * over the scan root Object3D) so this spec can predict exactly where a known LOCAL (raw,
 * pre-normalization) point on the fixture ends up in world space, at whatever normalization the
 * live app currently has (read via the seam - see this file's header comment on the seam gap
 * this works around). Duplicated rather than imported because ingest.ts's module graph pulls in
 * browser-only loader/worker code that would need a DOM to import in a plain Playwright/Node
 * context; this is intentionally tiny and stays byte-for-byte in step with that function's math.
 */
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

/** World point -> CSS client (page) coordinates, using the fixed default camera above. */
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

async function getNormalization(page: Page): Promise<NormalizationLike> {
  // biome-ignore lint/suspicious/noExplicitAny: window.__shelves's snapshot type isn't visible here.
  const state: any = await page.evaluate(() => window.__shelves?.getState());
  return state.scan.normalization;
}

/**
 * The seam (window.__shelves.getState()) only returns `doc` (see src/app/testHook.ts) - there is
 * no UI toolbar yet to switch P2 tools either, so this dynamically imports the real store module
 * in-page, matching the established fallback pattern already used by
 * e2e/scan-ingest.spec.ts's "corrupt file" case for actions with no UI trigger yet. See this
 * spec's accompanying report for what's requested from the seam owners (rendering/interaction
 * engineers) to remove the need for this.
 */
async function setActiveTool(page: Page, tool: 'measure' | 'calibrate' | 'select'): Promise<void> {
  await page.evaluate(async (t) => {
    const { useStore } = await import('/src/state/store.ts');
    useStore.getState().setActiveTool(t as 'measure' | 'calibrate' | 'select');
  }, tool);
}

async function getHistoryAndMeasurements(page: Page) {
  return page.evaluate(async () => {
    const { useStore } = await import('/src/state/store.ts');
    const s = useStore.getState();
    return {
      measurementIds: Object.keys(s.doc.measurements),
      historyPastLength: s.history.past.length,
    };
  });
}

async function clickWorldPoint(page: Page, world: Vector3): Promise<void> {
  const rect = await canvasRect(page);
  const { x, y } = worldToClient(world, rect);
  await page.mouse.click(x, y);
}

async function loadFixture(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('scan-file-input').setInputFiles(path.join(fixturesDir, FIXTURE_FILENAME));
  await page.evaluate(() => window.__shelves?.ready());
}

test.describe('measure + calibrate (P2)', () => {
  test('measures a known wall span, calibrates a deliberately-wrong-then-corrected distance, re-measures in both unit systems', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(String(err)));

    await loadFixture(page);

    const normalization0 = await getNormalization(page);
    expect(normalization0.unitScale).toBeCloseTo(1, 6);
    expect(normalization0.upCorrection).toBe('none');

    await test.step('Esc mid-measurement cancels with no measurement and no history entry', async () => {
      await setActiveTool(page, 'measure');
      const before = await getHistoryAndMeasurements(page);

      const worldA = localToWorld(LOCAL_A, normalization0);
      const rect = await canvasRect(page);
      const { x, y } = worldToClient(worldA, rect);
      await page.mouse.click(x, y); // places point A only, awaiting the second click

      await page.keyboard.press('Escape');

      const after = await getHistoryAndMeasurements(page);
      expect(after.measurementIds).toEqual(before.measurementIds);
      expect(after.historyPastLength).toBe(before.historyPastLength);
    });

    let firstMeasurementId = '';

    await test.step('measure the known-dimension wall span and read the label in both unit systems', async () => {
      const worldA = localToWorld(LOCAL_A, normalization0);
      const worldB = localToWorld(LOCAL_B, normalization0);
      await clickWorldPoint(page, worldA);
      await clickWorldPoint(page, worldB);
      await page.evaluate(() => window.__shelves?.frameSettled());

      // biome-ignore lint/suspicious/noExplicitAny: window.__shelves's snapshot type isn't visible here.
      const state: any = await page.evaluate(() => window.__shelves?.getState());
      const entries = Object.entries(state.measurements) as [string, MeasurementLike][];
      expect(entries).toHaveLength(1);
      const [id, m] = entries[0] as [string, MeasurementLike];
      firstMeasurementId = id;
      const rawDistance = Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1], m.b[2] - m.a[2]);
      expect(rawDistance).toBeGreaterThan(GROUND_TRUTH_METERS - RAW_TOLERANCE_M);
      expect(rawDistance).toBeLessThan(GROUND_TRUTH_METERS + RAW_TOLERANCE_M);

      const row = page.getByTestId('measurement-row').first();
      await expect(row).toBeVisible();
      const text = (await row.textContent()) ?? '';
      expect(text).toContain(formatLength(GROUND_TRUTH_METERS, 'm'));
      expect(text).toContain(formatLength(GROUND_TRUTH_METERS, 'ftin'));
    });

    await test.step('toggling the m/ft top-bar preference does not break the (always-dual) label', async () => {
      // MeasurementsList/MeasurementLayer always render both unit systems side by side
      // (formatDual) regardless of prefs.unit (see src/core/units.ts, src/ui/MeasurementsList.tsx)
      // - the top-bar toggle only affects the calibrate prompt's default parse unit. This already
      // satisfies "both unit systems" at all times; this step just exercises the real control
      // (a genuine button click) and confirms it doesn't regress the label.
      const imperialToggle = page.getByRole('button', { name: 'ft', exact: true });
      await imperialToggle.click();
      await expect(imperialToggle).toHaveAttribute('aria-pressed', 'true');

      const row = page.getByTestId('measurement-row').first();
      const text = (await row.textContent()) ?? '';
      expect(text).toContain(formatLength(GROUND_TRUTH_METERS, 'm'));
      expect(text).toContain(formatLength(GROUND_TRUTH_METERS, 'ftin'));

      const metricToggle = page.getByRole('button', { name: 'm', exact: true });
      await metricToggle.click();
      await expect(metricToggle).toHaveAttribute('aria-pressed', 'true');
    });

    const wrongKnownDistance = 5; // deliberately wrong: ground truth is 3.9 m

    await test.step('calibrate with a deliberately wrong known distance', async () => {
      await setActiveTool(page, 'calibrate');
      const worldA = localToWorld(LOCAL_A, normalization0); // scale is still 1 here
      const worldB = localToWorld(LOCAL_B, normalization0);

      let dialogMessage = '';
      page.once('dialog', async (dialog) => {
        dialogMessage = dialog.message();
        await dialog.accept(String(wrongKnownDistance));
      });
      await clickWorldPoint(page, worldA);
      await clickWorldPoint(page, worldB);

      await page.waitForFunction(
        () => window.__shelves?.getState().scan?.normalization.calibration !== undefined,
      );

      expect(dialogMessage).toMatch(/Known distance/);
      const rawMatch = dialogMessage.match(/raw ([\d.]+)/);
      expect(rawMatch).not.toBeNull();
      const promptedRawDistance = Number(rawMatch?.[1]);
      expect(promptedRawDistance).toBeGreaterThan(GROUND_TRUTH_METERS - CALIBRATION_TOLERANCE_M);
      expect(promptedRawDistance).toBeLessThan(GROUND_TRUTH_METERS + CALIBRATION_TOLERANCE_M);

      const normalization1 = await getNormalization(page);
      const expectedWrongScale = wrongKnownDistance / GROUND_TRUTH_METERS;
      expect(normalization1.unitScale).toBeCloseTo(expectedWrongScale, 3);
      expect(normalization1.floorY).toBeCloseTo(normalization0.floorY, 6);
      expect(normalization1.centerXZ[0]).toBeCloseTo(normalization0.centerXZ[0], 6);
      expect(normalization1.centerXZ[1]).toBeCloseTo(normalization0.centerXZ[1], 6);
    });

    await test.step('correct the calibration with the true known distance', async () => {
      const normalization1 = await getNormalization(page);
      const worldA = localToWorld(LOCAL_A, normalization1);
      const worldB = localToWorld(LOCAL_B, normalization1);

      let dialogMessage = '';
      page.once('dialog', async (dialog) => {
        dialogMessage = dialog.message();
        await dialog.accept(String(GROUND_TRUTH_METERS));
      });
      await clickWorldPoint(page, worldA);
      await clickWorldPoint(page, worldB);

      await page.waitForFunction((expectedScale) => {
        const n = window.__shelves?.getState().scan?.normalization;
        return n !== undefined && Math.abs(n.unitScale - expectedScale) < 1e-3;
      }, 1);

      // The re-picked points, at the (still wrong) scale from the previous step, should measure
      // back out to ~wrongKnownDistance - confirming the deliberately-wrong calibration actually
      // took effect and this second calibration is correcting a real (if self-inflicted) drift,
      // not a no-op.
      const rawMatch = dialogMessage.match(/raw ([\d.]+)/);
      const promptedRawDistance = Number(rawMatch?.[1]);
      expect(promptedRawDistance).toBeGreaterThan(wrongKnownDistance - CALIBRATION_TOLERANCE_M);
      expect(promptedRawDistance).toBeLessThan(wrongKnownDistance + CALIBRATION_TOLERANCE_M);

      const normalization2 = await getNormalization(page);
      expect(normalization2.unitScale).toBeCloseTo(1, 3);
    });

    await test.step('re-measure the same known span and confirm the label reads correctly again, both unit systems', async () => {
      await setActiveTool(page, 'measure');
      const normalization2 = await getNormalization(page);
      const worldA = localToWorld(LOCAL_A, normalization2);
      const worldB = localToWorld(LOCAL_B, normalization2);
      await clickWorldPoint(page, worldA);
      await clickWorldPoint(page, worldB);
      await page.evaluate(() => window.__shelves?.frameSettled());

      // biome-ignore lint/suspicious/noExplicitAny: window.__shelves's snapshot type isn't visible here.
      const state: any = await page.evaluate(() => window.__shelves?.getState());
      const entries = Object.entries(state.measurements) as [string, MeasurementLike][];
      expect(entries).toHaveLength(2);
      const [, m] = entries.find(([id]) => id !== firstMeasurementId) as [string, MeasurementLike];
      const rawDistance = Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1], m.b[2] - m.a[2]);
      expect(rawDistance).toBeGreaterThan(GROUND_TRUTH_METERS - RAW_TOLERANCE_M);
      expect(rawDistance).toBeLessThan(GROUND_TRUTH_METERS + RAW_TOLERANCE_M);

      const rows = page.getByTestId('measurement-row');
      await expect(rows).toHaveCount(2);
      const lastRowText = (await rows.last().textContent()) ?? '';
      expect(lastRowText).toContain(formatLength(GROUND_TRUTH_METERS, 'm'));
      expect(lastRowText).toContain(formatLength(GROUND_TRUTH_METERS, 'ftin'));
    });

    expect(consoleErrors, 'console/page errors during the whole flow').toEqual([]);
  });
});
