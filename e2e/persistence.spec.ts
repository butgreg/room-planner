import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page, test } from '@playwright/test';
import { PerspectiveCamera, Quaternion, Vector3 } from 'three';

// P4 acceptance criterion (see the plan's Build order / Verification sections, "Persistence"):
//   "e2e: autosave then page.reload() asserting the restored SceneDoc deep-equals the saved one;
//    projects don't bleed."
//
// Follows scan-ingest.spec.ts / measure-calibrate.spec.ts / parametric-placement.spec.ts's
// established conventions: the small `-e2e` fixture variant, real pointer events and real file
// inputs, all waits through the window.__shelves seam or genuine Playwright locator polling -
// never waitForTimeout.
//
// SEAM GAP NOTE for whoever owns app/testHook.ts's `ready()` next: `ready()` waits on
// `project.bootStatus === 'ready'` and `scanLoad.status`/`doc.scan.bvhReady`, which covers the
// initial page-load ingest path (`loadScan`) correctly, but NOT `store.ts`'s `newProject`/
// `openProject` - those mutate `doc.scan`/`scanId` directly inside a single `set()` call without
// ever touching `scanLoad.status`, so calling `ready()` right after triggering a project switch
// can resolve on STALE (pre-switch) state instead of waiting for the switch to actually land.
// This spec works around it by polling a signal that's provably atomic with the switch instead
// (the TopBar's project-name text, which store.ts's openProject/newProject set in the exact same
// `set()` call as `doc.scan`/`scanId` - see `openProjectByName`/`newProjectViaMenu` below) rather
// than by adding a sleep. If a future change makes project-switching go through `scanLoad`-like
// status tracking, `ready()` should be extended to cover it and this workaround can be dropped.
//
// FIXED DURING THIS PHASE (ui/TopBar.tsx): `ProjectMenu`'s "Open" flyout submenu
// (`data-testid="project-open-list"`) was completely unclickable - the OUTER dropdown (`role="menu"`
// div, TopBar.tsx's `ProjectMenu`) set `overflow-hidden`, and the "Open" item's flyout (`right-full`,
// positioned to the LEFT of its `w-48` parent) was a DESCENDANT of that same clipped container, so
// the entire flyout rendered outside its ancestor's clipping box and was invisible AND
// non-interactive. Fixed by dropping `overflow-hidden` from the outer `role="menu"` div -
// `rounded-panel` alone already keeps the menu's own corners looking right without it. This spec
// drives the real "Open" submenu (`openProjectByName` below) through genuine pointer events.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(__dirname, '../fixtures');
const FIXTURE_FILENAME = 'room-textured-e2e.glb';

// Matches scripts/make-fixtures.ts's ROOM_DEPTH (see fixtures/manifest.json's `room` block) -
// the wall this spec's placements/measurements target sits at local z = ROOM_DEPTH.
const ROOM_DEPTH = 3;

// Matches the fixed default camera (src/app/Viewport.tsx's Canvas `camera` prop), unmoved until
// this spec's own orbit gesture - see e2e/measure-calibrate.spec.ts / parametric-placement.spec.ts
// for the same constants and rationale.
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

/** Duplicated from measure-calibrate.spec.ts / parametric-placement.spec.ts (same rationale
 * documented there: tiny, mirrors scan/pipeline/ingest.ts's `applyNormalizationTransform` exactly,
 * and importing the real module would drag browser-only loader/worker code into plain Node). */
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

/** World point -> CSS client (page) coordinates, using the fixed default camera above. Only valid
 * BEFORE this spec's own orbit gesture moves the camera - every placement/measurement click must
 * happen first. */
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

// biome-ignore lint/suspicious/noExplicitAny: loosely-typed doc-slice mirror, matches sibling specs' convention.
async function getDoc(page: Page): Promise<any> {
  return page.evaluate(() => window.__shelves?.getState());
}

/**
 * Mirrors src/state/store.ts's `docToSceneDoc` exactly: the seam's `getState()` returns the raw
 * doc SLICE (objects/measurements as Records, plus objectOrder/scanId, which are never part of
 * the persisted `SceneDoc`), whereas the P4 gate is specifically about the *persisted SceneDoc*
 * round-tripping. `scanId` is deliberately excluded here - it's a key into the module-level THREE
 * asset registry (scan/assets.ts), freshly regenerated on every ingest/restore, and genuinely
 * never part of the persisted shape (confirmed against store.ts's docToSceneDoc).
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

async function clickWorldPoint(page: Page, world: Vector3): Promise<void> {
  const rect = await canvasRect(page);
  const { x, y } = worldToClient(world, rect);
  await page.mouse.click(x, y);
}

async function loadFixtureScan(page: Page): Promise<void> {
  await page.getByTestId('scan-file-input').setInputFiles(path.join(fixturesDir, FIXTURE_FILENAME));
  await page.evaluate(() => window.__shelves?.ready());
}

/** Opens the catalog drawer, picks the given def's card (arming the place tool), then clicks the
 * given WORLD point to drop it. Mirrors parametric-placement.spec.ts's helper of the same name. */
async function placeViaCatalog(page: Page, typeId: string, world: Vector3): Promise<void> {
  await page.getByTestId('tool-add').click();
  await page.getByTestId(`catalog-card-${typeId}`).click();
  await clickWorldPoint(page, world);
  await page.evaluate(() => window.__shelves?.frameSettled());
}

/** Switches to the Measure tool (a real ToolRail button - no store-import fallback needed here,
 * unlike measure-calibrate.spec.ts's P2-era spec which predates this button), clicks two world
 * points to create one measurement, then switches back to Select. */
async function addWallMeasurement(page: Page, worldA: Vector3, worldB: Vector3): Promise<void> {
  await page.getByTestId('tool-measure').click();
  await clickWorldPoint(page, worldA);
  await clickWorldPoint(page, worldB);
  await page.evaluate(() => window.__shelves?.frameSettled());
  await page.getByTestId('tool-select').click();
}

/**
 * A real orbit drag: pointerdown on empty canvas (never over the placed objects' 'placed-objects'
 * raycast group, which is the ONLY thing the select tool's pointerdown arbitration tests - see
 * scene/InteractionController.tsx's header comment) leaves CameraControls to own the gesture
 * entirely, exactly like a user dragging to look around. Must run LAST, after every
 * placement/measurement click above (which depend on the camera being at its known fixed pose).
 */
async function orbitCamera(page: Page): Promise<void> {
  const rect = await canvasRect(page);
  const from = { x: rect.left + rect.width * 0.08, y: rect.top + rect.height * 0.12 };
  const to = { x: rect.left + rect.width * 0.24, y: rect.top + rect.height * 0.3 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  // e2e mode zeroes CameraControls' smoothTime (src/scene/CameraRig.tsx), so 'sleep' - and the
  // resulting doc.camera commit - fires within the same settle, not after a damping animation.
  await page.waitForFunction(() => window.__shelves?.getState().camera !== null);
  await page.evaluate(() => window.__shelves?.frameSettled());
}

/**
 * Reads the CURRENTLY open project's row straight out of the real IndexedDB `projects` store
 * (bypassing the store/UI entirely), returning object/measurement counts and whether a camera
 * pose is present. `projectId` is read via the same in-page dynamic-import-of-the-real-store
 * fallback measure-calibrate.spec.ts / parametric-placement.spec.ts already use for store state
 * the `window.__shelves` seam doesn't expose.
 */
async function readPersistedProjectShape(
  page: Page,
): Promise<{ objectCount: number; measurementCount: number; cameraSet: boolean } | null> {
  return page.evaluate(async () => {
    const { useStore } = await import('/src/state/store.ts');
    const projectId = useStore.getState().project.projectId;
    if (!projectId) return null;
    return await new Promise<{
      objectCount: number;
      measurementCount: number;
      cameraSet: boolean;
    } | null>((resolve) => {
      const req = indexedDB.open('shelves');
      req.onerror = () => resolve(null);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('projects', 'readonly');
        const getReq = tx.objectStore('projects').get(projectId);
        getReq.onsuccess = () => {
          const row = getReq.result as
            | { scene: { objects: unknown[]; measurements: unknown[]; camera: unknown } }
            | undefined;
          db.close();
          resolve(
            row
              ? {
                  objectCount: row.scene.objects.length,
                  measurementCount: row.scene.measurements.length,
                  cameraSet: row.scene.camera !== null,
                }
              : null,
          );
        };
        getReq.onerror = () => {
          db.close();
          resolve(null);
        };
      };
    });
  });
}

/**
 * A real, state-based wait for the debounced autosave write to actually complete - not a sleep.
 *
 * First attempt (kept here as a cautionary note, not the implementation): poll the TopBar's
 * save-state dot (`data-testid="save-state"`, `data-save-state` attribute) for a 'saved' ->
 * not-'saved' -> 'saved' cycle. That turned out to be a genuine flake source, confirmed by an
 * actual failing run, not just a theoretical concern: `persistence/autosave.ts` never flips
 * `project.saveState` away from 'saved' the instant an edit happens (only its own debounced
 * flush does, briefly, for the duration of one real IndexedDB get+put round trip - often single-
 * digit milliseconds), and Playwright's assertion polling interval is not guaranteed to land
 * inside that window.
 *
 * Second attempt (also not the implementation, also a real bug found in the process, worth
 * flagging for anyone else writing async `page.waitForFunction` predicates in this codebase):
 * `page.waitForFunction(async () => {...})` in the installed Playwright version (1.61.1) does
 * NOT correctly await the predicate's resolved value - calling an `async` function synchronously
 * returns a (truthy) Promise object, and empirically this resolves `waitForFunction` on the very
 * first poll regardless of what that promise eventually resolves to, confirmed with an isolated
 * repro (an async predicate that returns `false` on every call still resolved in ~30ms). Every
 * `page.waitForFunction` call in this spec (and its sibling specs) is a plain SYNCHRONOUS
 * predicate reading `window.__shelves.getState()` directly, which is unaffected - only an async
 * predicate doing awaited work (like an indexedDB round trip) inside `waitForFunction` itself
 * hits this.
 *
 * The fix: poll from the NODE side instead, via `expect.poll`, which repeatedly calls (and
 * correctly awaits) `readPersistedProjectShape` - a plain `page.evaluate` round trip, which DOES
 * correctly await in-page promises (this is standard, well-tested Playwright behavior, unlike
 * `waitForFunction`'s async-predicate handling above). This asks "has the write for THIS content
 * landed yet" against the actual persisted fact, deterministically, regardless of how briefly (or
 * for how long) the UI's 'saving' indicator is observable.
 */
async function waitForProjectPersisted(
  page: Page,
  expected: { objectCount: number; measurementCount: number; cameraSet?: boolean },
): Promise<void> {
  await expect
    .poll(() => readPersistedProjectShape(page))
    .toEqual({
      objectCount: expected.objectCount,
      measurementCount: expected.measurementCount,
      cameraSet: expected.cameraSet ?? expect.any(Boolean),
    });
}

async function renameProjectViaUI(page: Page, name: string): Promise<void> {
  await page.getByTestId('project-name').click();
  const input = page.getByTestId('project-name-input');
  await input.fill(name);
  await input.press('Enter');
  await expect(page.getByTestId('project-name')).toHaveText(name);
}

/** Creates a brand new project via the top bar's "..." menu and waits for the switch to land
 * (see this file's header SEAM GAP NOTE on why project-name text, not `ready()`, is the wait). */
async function newProjectViaMenu(page: Page): Promise<void> {
  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('project-menu-new').click();
  await expect(page.getByTestId('project-name')).toHaveText('Untitled project');
}

/** Switches to a previously-saved project by name via the top bar's real "..." > "Open" submenu
 * (see this file's header SEAM GAP NOTE on why project-name text, not `ready()`, is the wait). */
async function openProjectByName(page: Page, name: string): Promise<void> {
  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('project-menu-open').click();
  await page.getByTestId('project-open-item').filter({ hasText: name }).click();
  await expect(page.getByTestId('project-name')).toHaveText(name);
}

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(String(err)));
  return errors;
}

test.describe('persistence (P4)', () => {
  test('autosave then reload restores the exact same SceneDoc: scan, placed object, measurement, and camera pose', async ({
    page,
  }) => {
    // Timeout-margin fix (found and fixed while adding P6 coverage in a sibling task - see
    // e2e/parametric-placement.spec.ts's identical precedent/rationale for the same root cause):
    // this test does real work - load, place, measure, orbit, poll real IndexedDB for the
    // debounced autosave write, `page.reload()`, wait for full boot-restore - and P6 added several
    // always-mounted per-object decorations (DimensionLines, ClearanceHints, SnapFlash, on top of
    // P5's SelectionFootprint/RotateRing) that make ordinary placement/render work genuinely
    // slower than it used to be. Confirmed directly (not assumed): an isolated instrumented rerun
    // of this exact test with the suite's DEFAULT 30s timeout removed measured ~32s of real,
    // linearly-progressing work with no step ever stalling - every one of this test's own await
    // points resolved normally in sequence, right up through its final assertions - it just
    // doesn't fit in 30s anymore. That is a timeout-margin problem, not a race or a genuine hang,
    // so the fix is headroom, exactly like the sibling spec's.
    test.setTimeout(60_000);

    const consoleErrors = trackConsoleErrors(page);
    await page.goto('/');
    await page.evaluate(() => window.__shelves?.ready());

    await loadFixtureScan(page);
    const normalization = await getNormalization(page);

    // A point well inside wallZD's rectangle (local x in [0,4], y in [0,2.5], z = ROOM_DEPTH
    // fixed) - the same verified-safe row parametric-placement.spec.ts and
    // measure-calibrate.spec.ts already establish is clear of every other face.
    await placeViaCatalog(
      page,
      'shelvingUnit',
      localToWorld(new Vector3(1.0, 1.0, ROOM_DEPTH), normalization),
    );
    await addWallMeasurement(
      page,
      localToWorld(new Vector3(2.5, 1.0, ROOM_DEPTH), normalization),
      localToWorld(new Vector3(3.5, 1.0, ROOM_DEPTH), normalization),
    );
    await orbitCamera(page);

    const before = await getDoc(page);
    expect(Object.keys(before.objects)).toHaveLength(1);
    expect(Object.keys(before.measurements)).toHaveLength(1);
    expect(before.camera).not.toBeNull();
    expect(before.scan).toBeTruthy();

    await waitForProjectPersisted(page, { objectCount: 1, measurementCount: 1, cameraSet: true });

    await page.reload();
    await page.evaluate(() => window.__shelves?.ready());

    const after = await getDoc(page);

    // scanId is a fresh key into the module-level THREE asset registry every time a scan is
    // (re)ingested/restored (scan/assets.ts) - it's explicitly NOT part of the persisted
    // SceneDoc (see store.ts's docToSceneDoc), so it's expected to differ across a reload. Assert
    // that explicitly rather than silently ignoring it, so this spec would notice if that ever
    // stopped being true (e.g. some future caching optimization that reused registry ids).
    expect(after.scanId).toBeTruthy();
    expect(after.scanId).not.toBe(before.scanId);

    // The actual P4 gate: the restored SceneDoc (the persisted shape, not the raw doc slice)
    // deep-equals the one that was saved.
    expect(toSceneDocShape(after)).toEqual(toSceneDocShape(before));

    expect(consoleErrors, 'console/page errors across load, edit, save, and reload').toEqual([]);
  });

  test("projects don't bleed: switching between two projects keeps each project's content independent", async ({
    page,
  }) => {
    const consoleErrors = trackConsoleErrors(page);
    await page.goto('/');
    await page.evaluate(() => window.__shelves?.ready());

    // Project A: the project boot-restore creates automatically on first launch (see
    // persistence/bootstrap.ts) - renamed and given a scan + one placed object.
    await renameProjectViaUI(page, 'Project Alpha');
    await loadFixtureScan(page);
    const normalizationA = await getNormalization(page);
    await placeViaCatalog(
      page,
      'shelvingUnit',
      localToWorld(new Vector3(1.0, 1.0, ROOM_DEPTH), normalizationA),
    );
    await waitForProjectPersisted(page, { objectCount: 1, measurementCount: 0 });

    const projectAContent = await getDoc(page);
    expect(Object.keys(projectAContent.objects)).toHaveLength(1);
    expect(Object.keys(projectAContent.measurements)).toHaveLength(0);

    // Project B: a brand new project (EmptyState/scan-file-input remounts once `doc.scan` resets
    // to null - see app/App.tsx), given its OWN scan and two DIFFERENT placed objects, so the two
    // projects are distinguishable by both name and object count/type.
    await newProjectViaMenu(page);
    await renameProjectViaUI(page, 'Project Beta');
    await loadFixtureScan(page);
    const normalizationB = await getNormalization(page);
    await placeViaCatalog(
      page,
      'shelvingUnit',
      localToWorld(new Vector3(0.5, 1.0, ROOM_DEPTH), normalizationB),
    );
    await placeViaCatalog(
      page,
      'countertop',
      localToWorld(new Vector3(2.5, 1.0, ROOM_DEPTH), normalizationB),
    );
    await waitForProjectPersisted(page, { objectCount: 2, measurementCount: 0 });

    const projectBContent = await getDoc(page);
    expect(Object.keys(projectBContent.objects)).toHaveLength(2);
    const projectBTypeIds = (Object.values(projectBContent.objects) as { typeId: string }[])
      .map((o) => o.typeId)
      .sort();
    expect(projectBTypeIds).toEqual(['countertop', 'shelvingUnit']);

    // Switch back to A: content must be EXACTLY what was placed in A, not fused with B's (e.g.
    // three objects, or B's countertop leaking in).
    await openProjectByName(page, 'Project Alpha');
    const reopenedA = await getDoc(page);
    expect(Object.keys(reopenedA.objects)).toHaveLength(1);
    expect(toSceneDocShape(reopenedA)).toEqual(toSceneDocShape(projectAContent));

    // And switch to B again: same check, the other direction.
    await openProjectByName(page, 'Project Beta');
    const reopenedB = await getDoc(page);
    expect(Object.keys(reopenedB.objects)).toHaveLength(2);
    expect(toSceneDocShape(reopenedB)).toEqual(toSceneDocShape(projectBContent));

    expect(consoleErrors, 'console/page errors across the whole project-switching flow').toEqual(
      [],
    );
  });
});
