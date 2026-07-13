import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page, test } from '@playwright/test';
import { PerspectiveCamera, Quaternion, Vector3 } from 'three';

// P6 acceptance criterion (see the plan's Build order / Verification sections, "Polish +
// portability"):
//   "e2e: export via the download API, import in a brand-new browser context (clean profile)
//    asserting scene equality + viewport golden match; goldens added for ghost (valid/invalid),
//    selection feedback, measurement chips, clipping cut, x-ray."
//
// This file covers the export/import half of that sentence. The goldens half lives in
// e2e/viewport-p6.spec.ts.
//
// Follows measure-calibrate.spec.ts / parametric-placement.spec.ts / persistence.spec.ts's
// established conventions: the small `-e2e` fixture variant, real pointer events, a REAL
// download driven through the actual `project-menu-export` UI (never a direct
// `exportProject()` call - `src/persistence/exportImport.test.ts` already covers that function
// in isolation against a real idb instance; this spec's whole reason to exist is the parts that
// module-level test structurally cannot cover: the real `<a download>` Blob-URL click path and a
// genuinely separate browser profile importing the resulting bytes), and all waits through the
// window.__shelves seam or genuine Playwright locator/waitForFunction polling - never
// waitForTimeout.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(__dirname, '../fixtures');
const FIXTURE_FILENAME = 'room-textured-e2e.glb';

// Matches scripts/make-fixtures.ts's ROOM_WIDTH/ROOM_DEPTH (see fixtures/manifest.json's `room`
// block) - same verified-safe wall row every sibling spec places/measures against.
const ROOM_DEPTH = 3;

// Matches the fixed default camera (src/app/Viewport.tsx's Canvas `camera` prop), unmoved
// throughout this spec - the same camera e2e/viewport.spec.ts's golden and every sibling spec is
// pinned to, which is exactly what makes the "viewport golden match" half of the gate meaningful:
// both the source and reimported page render the identical scene from the identical camera.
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

/** Duplicated from persistence.spec.ts / parametric-placement.spec.ts (same rationale documented
 * there: tiny, mirrors scan/pipeline/ingest.ts's `applyNormalizationTransform` exactly, and
 * importing the real module would drag browser-only loader/worker code into plain Node). */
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

async function clickWorldPoint(page: Page, world: Vector3): Promise<void> {
  const rect = await canvasRect(page);
  const { x, y } = worldToClient(world, rect);
  await page.mouse.click(x, y);
}

async function getNormalization(page: Page): Promise<NormalizationLike> {
  // biome-ignore lint/suspicious/noExplicitAny: window.__shelves's snapshot type isn't visible here.
  const state: any = await page.evaluate(() => window.__shelves?.getState());
  return state.scan.normalization;
}

// biome-ignore lint/suspicious/noExplicitAny: loosely-typed doc-slice mirror, matches sibling specs' convention.
async function getDoc(page: Page): Promise<any> {
  return page.evaluate(() => window.__shelves?.getState());
}

/**
 * Mirrors persistence.spec.ts's `toSceneDocShape` exactly (same rationale: the seam's
 * `getState()` returns the raw doc SLICE - objects/measurements as Records, plus
 * objectOrder/scanId, neither of which is part of the persisted `SceneDoc` - so this reshapes it
 * into the actual exported/imported payload shape before comparing). `scanId` is excluded for the
 * same reason persistence.spec.ts excludes it: a key into the module-level THREE asset registry,
 * freshly regenerated on every ingest, never part of the persisted/exported shape.
 */
// biome-ignore lint/suspicious/noExplicitAny: mirrors the getDoc/getState loose typing above.
function toSceneDocShape(doc: any) {
  return {
    scan: doc.scan,
    objects: doc.objectOrder.map((id: string) => doc.objects[id]),
    measurements: Object.values(doc.measurements),
    camera: doc.camera,
  };
}

async function loadFixture(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(() => window.__shelves?.ready());
  await page.getByTestId('scan-file-input').setInputFiles(path.join(fixturesDir, FIXTURE_FILENAME));
  await page.evaluate(() => window.__shelves?.ready());
}

async function placeViaCatalog(page: Page, typeId: string, world: Vector3): Promise<void> {
  await page.getByTestId('tool-add').click();
  await page.getByTestId(`catalog-card-${typeId}`).click();
  await clickWorldPoint(page, world);
  await page.evaluate(() => window.__shelves?.frameSettled());
}

async function placeCuratedAssetViaCatalog(page: Page, id: string, world: Vector3): Promise<void> {
  await page.getByTestId('tool-add').click();
  await page.getByTestId(`catalog-card-curated-${id}`).click();
  await clickWorldPoint(page, world);
  await page.evaluate(() => window.__shelves?.frameSettled());
}

async function addWallMeasurement(page: Page, worldA: Vector3, worldB: Vector3): Promise<void> {
  await page.getByTestId('tool-measure').click();
  await clickWorldPoint(page, worldA);
  await clickWorldPoint(page, worldB);
  await page.evaluate(() => window.__shelves?.frameSettled());
  await page.getByTestId('tool-select').click();
  // Deselect: a stray selection (the select tool re-arms on the last-clicked point, which here
  // is empty canvas, so nothing should be selected anyway) must never leave the Inspector's
  // floating panel on screen for the viewport golden comparison below.
  await page.keyboard.press('Escape');
}

async function renameProjectViaUI(page: Page, name: string): Promise<void> {
  await page.getByTestId('project-name').click();
  const input = page.getByTestId('project-name-input');
  await input.fill(name);
  await input.press('Enter');
  await expect(page.getByTestId('project-name')).toHaveText(name);
}

/**
 * Reads the CURRENTLY open project's row straight out of the real IndexedDB `projects` store -
 * duplicated from persistence.spec.ts's identically-named/-behaved helper (same rationale
 * documented there, including the `page.waitForFunction`-with-an-async-predicate gotcha: this
 * spec's own polling below goes through `expect.poll` from the Node side instead, never an async
 * `waitForFunction` predicate). `exportProject` (src/persistence/exportImport.ts) reads the
 * PERSISTED project row via `loadProject`, not the live in-memory store, so this spec must wait
 * for the debounced autosave to actually flush before exporting - discovered empirically while
 * writing this spec (see this task's report): triggering export immediately after placing objects
 * exported a STALE archive missing the just-placed sofa and measurement, because autosave's 800ms
 * debounce hadn't landed yet.
 */
async function readPersistedProjectShape(
  page: Page,
): Promise<{ objectCount: number; measurementCount: number } | null> {
  return page.evaluate(async () => {
    const { useStore } = await import('/src/state/store.ts');
    const projectId = useStore.getState().project.projectId;
    if (!projectId) return null;
    return await new Promise<{ objectCount: number; measurementCount: number } | null>(
      (resolve) => {
        const req = indexedDB.open('shelves');
        req.onerror = () => resolve(null);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('projects', 'readonly');
          const getReq = tx.objectStore('projects').get(projectId);
          getReq.onsuccess = () => {
            const row = getReq.result as
              | { scene: { objects: unknown[]; measurements: unknown[] } }
              | undefined;
            db.close();
            resolve(
              row
                ? {
                    objectCount: row.scene.objects.length,
                    measurementCount: row.scene.measurements.length,
                  }
                : null,
            );
          };
          getReq.onerror = () => {
            db.close();
            resolve(null);
          };
        };
      },
    );
  });
}

async function waitForProjectPersisted(
  page: Page,
  expected: { objectCount: number; measurementCount: number },
): Promise<void> {
  await expect.poll(() => readPersistedProjectShape(page)).toEqual(expected);
}

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(String(err)));
  return errors;
}

test.describe('export / import .shelves archive (P6)', () => {
  test('export via the real download UI, import in a brand-new browser context, scene equality + viewport golden match', async ({
    page,
    browser,
  }) => {
    test.setTimeout(60_000);

    const consoleErrors = trackConsoleErrors(page);
    await loadFixture(page);
    const normalization = await getNormalization(page);

    await renameProjectViaUI(page, 'Export Roundtrip Room');

    // One parametric object and one curated-asset object (task scope), plus one measurement -
    // three verified-safe wall spots along wallZD, same row every sibling spec already
    // establishes is clear of every other face.
    await placeViaCatalog(
      page,
      'shelvingUnit',
      localToWorld(new Vector3(0.5, 1.0, ROOM_DEPTH), normalization),
    );
    await page.keyboard.press('Escape'); // deselect so the Inspector doesn't intercept the next click
    await placeCuratedAssetViaCatalog(
      page,
      'sofa',
      localToWorld(new Vector3(2.5, 1.0, ROOM_DEPTH), normalization),
    );
    await page.keyboard.press('Escape');
    await addWallMeasurement(
      page,
      localToWorld(new Vector3(3.3, 1.0, ROOM_DEPTH), normalization),
      localToWorld(new Vector3(3.9, 1.0, ROOM_DEPTH), normalization),
    );

    const originalDoc = await getDoc(page);
    expect(Object.keys(originalDoc.objects)).toHaveLength(2);
    expect(Object.keys(originalDoc.measurements)).toHaveLength(1);
    expect(originalDoc.scan).toBeTruthy();

    // Wait for the debounced autosave to actually persist this content - see
    // `waitForProjectPersisted`'s doc comment above for why this is required before exporting.
    await waitForProjectPersisted(page, { objectCount: 2, measurementCount: 1 });

    await page.evaluate(() => window.__shelves?.frameSettled());

    // The real export path: open the "..." menu, click Export, and capture the actual download
    // the browser's `<a download>` click produces (src/ui/TopBar.tsx's `handleExport`) - never a
    // direct `exportProject()` call, which src/persistence/exportImport.test.ts already covers.
    await page.getByTestId('project-menu-button').click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('project-menu-export').click(),
    ]);
    const resolvedDownload = download;

    // Playwright's suggestedFilename() mirrors the real `a.download` attribute TopBar.tsx set
    // (`${projectName}.shelves`) - saving under that exact name means the FRESH project the
    // import creates derives the same name back out via exportImport.ts's `deriveProjectName`,
    // which strips only the `.shelves` suffix. This both exercises the real filename plumbing
    // and gives a simple, real (not seam-based) signal for "did the import actually land" in the
    // brand-new context below.
    expect(resolvedDownload.suggestedFilename()).toBe('Export Roundtrip Room.shelves');
    const scratchDir = mkdtempSync(path.join(os.tmpdir(), 'shelves-e2e-export-'));
    const archivePath = path.join(scratchDir, resolvedDownload.suggestedFilename());
    await resolvedDownload.saveAs(archivePath);

    // A viewport golden of the SOURCE page, right after export, before touching anything else -
    // compared below against the reimported page's own golden of the identical camera framing.
    await expect(page).toHaveScreenshot('export-import-source.png', { maxDiffPixelRatio: 0.01 });

    // "brand-new browser context (clean profile)" per the plan's literal wording - a genuinely
    // separate profile (its own cookies/localStorage/IndexedDB), not merely `page.reload()` or a
    // second tab in the same context. Explicitly inherits the project's configured `use` options
    // (baseURL, viewport, etc.) the same way Playwright's own `context`/`page` test fixtures do
    // when auto-creating the default context - `browser.newContext()` does NOT do this
    // automatically when called directly, so it must be passed explicitly or the second page
    // would navigate against no baseURL and render at a different viewport size, breaking both
    // the `page.goto('/')` shorthand and the screenshot comparison below.
    const freshContext = await browser.newContext(test.info().project.use);
    try {
      const freshPage = await freshContext.newPage();
      const freshConsoleErrors = trackConsoleErrors(freshPage);

      await freshPage.goto('/');
      await freshPage.evaluate(() => window.__shelves?.ready());

      // Confirm this is genuinely a clean profile: no project the source page created should be
      // reachable here (a real localStorage/IndexedDB leak between contexts would be a serious
      // bug in its own right, not just a test-hygiene issue).
      const freshProjectNameBeforeImport = await freshPage
        .getByTestId('project-name')
        .textContent();
      expect(freshProjectNameBeforeImport).not.toBe('Export Roundtrip Room');

      await freshPage.getByTestId('project-menu-button').click();
      await freshPage.getByTestId('project-menu-import').click();
      await freshPage.getByTestId('project-import-input').setInputFiles(archivePath);

      // Real, state-based wait: the imported project's name (derived from the archive's
      // filename) only appears once `importProject` -> `openProject` has fully landed - no seam
      // wait needed, `expect().toHaveText` already auto-retries.
      await expect(freshPage.getByTestId('project-name')).toHaveText('Export Roundtrip Room');
      await freshPage.evaluate(() => window.__shelves?.ready());
      await freshPage.evaluate(() => window.__shelves?.frameSettled());

      const importedDoc = await getDoc(freshPage);

      // scanId is a fresh registry key on every ingest/restore (see persistence.spec.ts's
      // identical assertion) - expected to differ, asserted explicitly rather than silently
      // excluded so this spec would notice if that ever stopped being true.
      expect(importedDoc.scanId).toBeTruthy();
      expect(importedDoc.scanId).not.toBe(originalDoc.scanId);

      // The actual P6 gate: the persisted SceneDoc shape deep-equals the original, modulo the
      // fields legitimately excluded above (mirrors persistence.spec.ts's established
      // `toSceneDocShape` precedent for exactly which fields are excluded and why).
      expect(toSceneDocShape(importedDoc)).toEqual(toSceneDocShape(originalDoc));

      // Viewport golden match: the reimported scene, same fixed camera, same content - pixel-
      // identical to the source page's own golden above (modulo antialiasing jitter).
      await expect(freshPage).toHaveScreenshot('export-import-source.png', {
        maxDiffPixelRatio: 0.01,
      });

      expect(freshConsoleErrors, 'console/page errors in the fresh imported context').toEqual([]);
    } finally {
      await freshContext.close();
    }

    expect(consoleErrors, 'console/page errors in the source context').toEqual([]);
  });
});
