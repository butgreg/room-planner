import { createHash } from 'node:crypto';
import { unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page, test } from '@playwright/test';
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Quaternion,
  Vector3,
} from 'three';
import { GLTFExporter } from 'three-stdlib';

// P5 acceptance criteria (see the plan's Build order / Verification sections, "Libraries"):
//   "e2e: upload a cm-authored GLB, confirm height, correct size vs measured wall; orphan sweep
//    reclaims assets."
// Plus the shared-geometry/refcounted-disposal follow-up flagged by the concurrent
// rendering-engineer agent's AssetObjectView/library/assets.ts work (see that module's header:
// clone(true) is shallow, so placing the SAME asset twice must share one template).
//
// Orphan sweep is deliberately NOT covered here as an e2e case - see
// src/persistence/gc.test.ts's "sweepOrphanedAssets integration with the real upload pipeline"
// describe block for why (no delete-project UI trigger exists yet, no idb blob-existence seam on
// window.__shelves, and uploaded assets are a deliberate global cross-project library reference
// that a project delete alone never orphans - a vitest test against the real persistence-layer
// pipeline is the more honest place for that assertion). This file covers what's genuinely only
// observable end-to-end: the real Catalog/upload UI and shared-instance GPU memory behavior.
//
// Follows parametric-placement.spec.ts / persistence.spec.ts's established conventions: the small
// `-e2e` fixture variant, real pointer events and real file inputs, all waits through the
// window.__shelves seam or genuine Playwright locator/waitForFunction polling - never
// waitForTimeout.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(__dirname, '../fixtures');
const FIXTURE_FILENAME = 'room-textured-e2e.glb';

// Matches scripts/make-fixtures.ts's ROOM_WIDTH/ROOM_DEPTH/ROOM_HEIGHT exactly (see
// fixtures/manifest.json's `room` block).
const ROOM_DEPTH = 3;
const ROOM_HEIGHT = 2.5;

// Matches the fixed default camera (src/app/Viewport.tsx's Canvas `camera` prop) - see
// parametric-placement.spec.ts for the same constants and rationale.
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

/** Duplicated from parametric-placement.spec.ts / persistence.spec.ts (same rationale documented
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

async function getNormalization(page: Page): Promise<NormalizationLike> {
  // biome-ignore lint/suspicious/noExplicitAny: window.__shelves's snapshot type isn't visible here.
  const state: any = await page.evaluate(() => window.__shelves?.getState());
  return state.scan.normalization;
}

// biome-ignore lint/suspicious/noExplicitAny: loosely-typed doc-slice mirror, matches sibling specs' convention.
async function getDoc(page: Page): Promise<any> {
  return page.evaluate(() => window.__shelves?.getState());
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

/** Opens the catalog drawer, picks the given curated library card (arming the place tool - see
 * ui/CatalogDrawer.tsx's LibrarySection), then clicks the given WORLD point to drop it. Mirrors
 * parametric-placement.spec.ts's `placeViaCatalog` helper for the Library section's cards. */
async function placeCuratedAssetViaCatalog(page: Page, id: string, world: Vector3): Promise<void> {
  await page.getByTestId('tool-add').click();
  await page.getByTestId(`catalog-card-curated-${id}`).click();
  await clickWorldPoint(page, world);
  await page.evaluate(() => window.__shelves?.frameSettled());
}

async function waitForGeometriesAtLeast(page: Page, minCount: number): Promise<number> {
  await page.waitForFunction(
    (min) => (window.__shelves?.getMemory()?.geometries ?? 0) >= min,
    minCount,
  );
  await page.evaluate(() => window.__shelves?.frameSettled());
  const count = await page.evaluate(() => window.__shelves?.getMemory()?.geometries);
  return count ?? 0;
}

/**
 * Waits for every curated library card's thumbnail to finish rendering (real state, not a sleep).
 *
 * WHY THIS MATTERS for gl.info.memory.geometries-based assertions specifically: `ui/App.tsx`
 * mounts `<CatalogDrawer>` unconditionally once a scan is loaded (`{hasScan && <CatalogDrawer
 * .../>}` - CSS alone controls open/closed, the drawer's children are never conditionally
 * mounted), so EVERY curated `AssetCard`'s thumbnail effect (`library/thumbnails.ts`'s
 * `getOrRenderThumbnail`) starts its own transient acquire-render-release cycle for ALL ten
 * curated items the moment the fixture scan finishes loading - independent of this spec's own
 * drawer-open/placement actions. Each cycle briefly acquires, then releases (and, if nothing else
 * is holding a reference, disposes) its OWN template - real, correct, self-contained behavior,
 * but `gl.info.memory.geometries` is a GLOBAL renderer counter, so any test that reads it while
 * these unrelated background cycles are still in flight risks observing an unrelated dispose
 * exactly during its own measurement window (confirmed by hand: an earlier version of the
 * shared-geometry test below flaked this way - a documented, unrelated background thumbnail
 * dispose landed between two of its own measurements). A card's `<img>` only ever renders once
 * `getOrRenderThumbnail`'s promise resolves, which is strictly AFTER its own `finally {
 * releaseAsset(ref) }` has already run - so waiting for every curated card's `<img>` is a real,
 * deterministic signal that this background churn has fully settled before this spec establishes
 * any geometries baseline.
 */
async function waitForAllCuratedThumbnails(page: Page): Promise<void> {
  const total = await page.evaluate(async () => {
    const { CURATED_LIBRARY } = await import('/src/library/manifest.ts');
    return CURATED_LIBRARY.length;
  });
  await expect(page.locator('[data-testid^="catalog-card-curated-"] img')).toHaveCount(total);
}

// Matches scripts/make-library.ts's buildChair(): seatH (0.45) + 0.02 - the seat panel's local
// y-center. See the shared-geometry test's doc comment below for why this is the click-target
// height, not the object's own transform.position.y (its floor-level base).
const CHAIR_SEAT_HEIGHT = 0.47;

interface TransformLike {
  position: [number, number, number];
}

function seatGrabWorld(transform: TransformLike): Vector3 {
  return new Vector3(
    transform.position[0],
    transform.position[1] + CHAIR_SEAT_HEIGHT,
    transform.position[2],
  );
}

async function selectedId(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const { useStore } = await import('/src/state/store.ts');
    return useStore.getState().selection.selectedId;
  });
}

async function deleteSelectedObject(page: Page): Promise<void> {
  await expect(page.getByTestId('inspector')).toBeVisible();
  await page.getByRole('button', { name: 'Delete object' }).click();
  await page.evaluate(() => window.__shelves?.frameSettled());
}

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(String(err)));
  return errors;
}

// ---------------------------------------------------------------------------------------------
// Upload-flow fixture: a tiny, deterministic "cm-authored" furniture GLB, generated inline with
// three-stdlib's GLTFExporter (the exact Node-side write path scripts/make-library.ts already
// established and confirmed working). Not committed under fixtures/ like the room-scan fixtures:
// unlike those (shared across four spec files, and part of the ingest pipeline's own real-scan
// validation story), this fixture exists purely to drive ONE spec's upload plumbing, so
// generating it fresh per run keeps it colocated and self-documenting rather than adding a
// throwaway binary asset to the repo. It is still fully deterministic (closed-form geometry, no
// randomness) - the sha-256 hash asserted against below is always computed from the exact bytes
// just written, so this never depends on byte-stability across runs, only within one.
//
// "cm-authored": the raw geometry's literal float units are centimeters (1 raw unit = 1 cm) -
// exactly the ambiguous-real-world-scale GLB the plan's own P5 gate text describes. A real user
// confirms the object's true height (in the dims dialog, typed as "90cm") and importUpload.ts's
// confirmUpload derives one uniform unitScale from that single confirmation.
// ---------------------------------------------------------------------------------------------

const RAW_WIDTH_CM = 25;
const RAW_DEPTH_CM = 25;
const RAW_HEIGHT_CM = 90;
const CONFIRMED_HEIGHT_INPUT = '90cm';
const EXPECTED_DIMS = { width: 0.25, depth: 0.25, height: 0.9 };

function buildFurnitureFixtureGroup(): Group {
  const group = new Group();
  group.name = 'fixture-lamp';
  const geometry = new BoxGeometry(RAW_WIDTH_CM, RAW_HEIGHT_CM, RAW_DEPTH_CM);
  geometry.translate(0, RAW_HEIGHT_CM / 2, 0);
  group.add(new Mesh(geometry, new MeshStandardMaterial({ color: 0x8899aa })));
  return group;
}

async function writeFurnitureFixtureGlb(): Promise<{ filePath: string; hash: string }> {
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(buildFurnitureFixtureGroup(), {
    binary: true,
    forceIndices: true,
  });
  if (!(result instanceof ArrayBuffer)) {
    throw new Error('expected binary (ArrayBuffer) GLTFExporter output for the fixture lamp');
  }
  const buffer = Buffer.from(result);
  const filePath = path.join(
    os.tmpdir(),
    `shelves-e2e-upload-fixture-${process.pid}-${Date.now()}.glb`,
  );
  writeFileSync(filePath, buffer);
  const hash = createHash('sha256').update(buffer).digest('hex');
  return { filePath, hash };
}

test.describe('library (P5)', () => {
  test('place a curated library item: the drawer card, the placed object, and the manifest dims all agree', async ({
    page,
  }) => {
    const consoleErrors = trackConsoleErrors(page);
    await loadFixture(page);
    const normalization = await getNormalization(page);

    // Manifest ground truth (src/library/manifest.ts) - duplicated verbatim rather than imported,
    // matching this suite's established "small, hand-verified constants over a live import that
    // would drag Vite-only `?url` asset resolution into a plain Node/Playwright context" pattern
    // (see localToWorld's doc comment above for the same rationale applied elsewhere).
    const SOFA_DIMS = { width: 2, depth: 0.95, height: 0.85 };

    const before = await getDoc(page);
    expect(Object.keys(before.objects)).toHaveLength(0);

    // Same verified-safe wall row parametric-placement.spec.ts/persistence.spec.ts establish -
    // see those files' header comments on why every real pointer click in this suite targets a
    // wall face, never the (never on-screen from this fixed camera) floor.
    const wallWorld = localToWorld(new Vector3(2.0, 1.0, ROOM_DEPTH), normalization);
    await placeCuratedAssetViaCatalog(page, 'sofa', wallWorld);

    const after = await getDoc(page);
    const newIds = Object.keys(after.objects).filter((id) => !(id in before.objects));
    expect(newIds).toHaveLength(1);
    const object = after.objects[newIds[0] as string];

    expect(object.kind).toBe('asset');
    expect(object.assetRef).toEqual({ source: 'curated', id: 'sofa' });
    expect(object.dims.width).toBeCloseTo(SOFA_DIMS.width, 6);
    expect(object.dims.depth).toBeCloseTo(SOFA_DIMS.depth, 6);
    expect(object.dims.height).toBeCloseTo(SOFA_DIMS.height, 6);

    expect(await selectedId(page)).toBe(newIds[0]);
    await expect(page.getByTestId('inspector')).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });

  test("upload flow: confirm a cm-authored GLB's true height, then place it at the correct real-world size", async ({
    page,
  }) => {
    const consoleErrors = trackConsoleErrors(page);
    const { filePath, hash } = await writeFurnitureFixtureGlb();

    try {
      await loadFixture(page);
      const normalization = await getNormalization(page);

      await page.getByTestId('tool-add').click();
      await expect(page.getByTestId('catalog-drawer')).toBeVisible();

      // No card for this asset yet - real user flow: click the upload trigger, pick the file via
      // the real <input type="file">, wait for the real dims-confirm dialog.
      await expect(page.getByTestId(`catalog-card-uploaded-${hash}`)).toHaveCount(0);
      await page.getByTestId('upload-model-trigger').click();
      await page.getByTestId('upload-model-input').setInputFiles(filePath);

      await expect(page.getByTestId('upload-dims-dialog')).toBeVisible();
      const heightInput = page.getByTestId('upload-dims-height-input');
      // Auto-waits for the dialog to leave its 'parsing' state (the input only renders once
      // parseUpload's raw-bbox read resolves) - no explicit sleep needed.
      await heightInput.fill(CONFIRMED_HEIGHT_INPUT);
      await page.getByTestId('upload-dims-confirm').click();

      // The dialog closes...
      await expect(page.getByTestId('upload-dims-dialog')).toHaveCount(0);
      // ...and the real, content-addressed card appears in "Your models".
      const uploadedCard = page.getByTestId(`catalog-card-uploaded-${hash}`);
      await expect(uploadedCard).toBeVisible();

      const wallWorld = localToWorld(new Vector3(1.5, 1.0, ROOM_DEPTH), normalization);
      await uploadedCard.click();
      await clickWorldPoint(page, wallWorld);
      await page.evaluate(() => window.__shelves?.frameSettled());

      const doc = await getDoc(page);
      const objectId = Object.keys(doc.objects).find(
        (id) =>
          doc.objects[id].kind === 'asset' &&
          doc.objects[id].assetRef.source === 'idb' &&
          doc.objects[id].assetRef.hash === hash,
      );
      if (!objectId) throw new Error('expected a placed uploaded asset referencing the real hash');
      const object = doc.objects[objectId];

      // Confirm height, correct size (per the plan's P5 gate text): the ONE dimension the user
      // typed lands exactly, and width/depth scale proportionally from the same uniform
      // unitScale (25cm raw -> 0.25m at the same 0.01 scale height used).
      expect(object.dims.height).toBeCloseTo(EXPECTED_DIMS.height, 6);
      expect(object.dims.width).toBeCloseTo(EXPECTED_DIMS.width, 6);
      expect(object.dims.depth).toBeCloseTo(EXPECTED_DIMS.depth, 6);

      // "...vs measured wall": a real dimensional-plausibility check against this fixture's own
      // known real-world room geometry (scripts/make-fixtures.ts's ROOM_HEIGHT) - the confirmed
      // real-world height must be sane relative to an actual measured reference in the scene, not
      // just internally self-consistent.
      expect(object.dims.height).toBeLessThan(ROOM_HEIGHT);

      expect(consoleErrors).toEqual([]);
    } finally {
      unlinkSync(filePath);
    }
  });

  // NOT A PRODUCT BUG (investigated further after this test was first landed as an acknowledged
  // `test.fail()` - see below): the original version of this test placed chair A, then, WITHOUT
  // deselecting, clicked a world point for chair B whose screen projection landed underneath the
  // Inspector panel (still showing for the still-selected chair A, top-right per the plan's UI
  // spec) - so the "second placement click" actually hit the Inspector's real Delete button, not
  // the canvas. That's correct DOM behavior (topmost element wins the click), not a reconciler bug:
  // confirmed by instrumenting `state/store.ts`'s `removeObject` with a stack trace, which pointed
  // straight at `ui/Inspector.tsx`'s delete button's `onClick`, not any `scene/` code path. The
  // `library/assets.ts` refcounting design (and `scene/AssetObjectView.tsx`/`PlacedObjects.tsx`)
  // were never at fault. Fixed here by deselecting (a real `Escape` keypress, matching this
  // repo's established `measure-calibrate.spec.ts` precedent) before placing the second instance,
  // so the Inspector isn't on screen to intercept the click - a general lesson for any future e2e
  // click driven by a raw world-to-screen projection: check it doesn't land under floating chrome.
  test('placing the same curated asset twice shares one template; the shared geometry stays resident until the LAST instance is deleted', async ({
    page,
  }) => {
    const consoleErrors = trackConsoleErrors(page);
    await loadFixture(page);
    const normalization = await getNormalization(page);

    // See this helper's doc comment: lets every OTHER curated item's background thumbnail
    // acquire/dispose cycle finish first, so it can never land inside this test's own
    // gl.info.memory.geometries measurement window below.
    await waitForAllCuratedThumbnails(page);
    await page.evaluate(() => window.__shelves?.frameSettled());

    const prePlacementBaseline = await page.evaluate(
      () => window.__shelves?.getMemory()?.geometries,
    );
    expect(prePlacementBaseline).not.toBeUndefined();
    const baseline = prePlacementBaseline as number;

    // 2m apart along the wall - comfortably clear of a dining chair's ~0.5m footprint (curated
    // manifest dims: 0.45m x 0.5m), so re-selecting one instance later can never accidentally hit
    // the other.
    const wallWorldA = localToWorld(new Vector3(1.0, 1.0, ROOM_DEPTH), normalization);
    const wallWorldB = localToWorld(new Vector3(3.0, 1.0, ROOM_DEPTH), normalization);

    await placeCuratedAssetViaCatalog(page, 'chair', wallWorldA);
    const afterFirst = await getDoc(page);
    const idA = Object.keys(afterFirst.objects).find(
      (id) =>
        afterFirst.objects[id].kind === 'asset' &&
        afterFirst.objects[id].assetRef.source === 'curated' &&
        afterFirst.objects[id].assetRef.id === 'chair',
    );
    if (!idA) throw new Error('expected a placed chair (A)');
    const transformA = afterFirst.objects[idA].transform;
    const geometriesAfterA = await waitForGeometriesAtLeast(page, baseline + 1);
    expect(geometriesAfterA).toBeGreaterThan(baseline);

    // Deselect chair A before placing B: A is still selected right after being placed, which
    // keeps its Inspector panel (floating top-right) on screen throughout B's placement. B's
    // world point can project underneath that panel depending on camera/wall geometry, and a
    // real DOM click there would hit the Inspector's controls instead of the canvas beneath it -
    // this Escape keypress (a real, already-wired shortcut - see
    // scene/InteractionController.tsx's Esc cascade) closes it first, matching what a real user
    // would naturally do, and keeps this test's click-by-world-projection approach honest.
    await page.keyboard.press('Escape');
    expect(await selectedId(page)).toBeNull();

    await placeCuratedAssetViaCatalog(page, 'chair', wallWorldB);
    const afterSecond = await getDoc(page);
    const idB = Object.keys(afterSecond.objects).find(
      (id) =>
        id !== idA &&
        afterSecond.objects[id].kind === 'asset' &&
        afterSecond.objects[id].assetRef.source === 'curated' &&
        afterSecond.objects[id].assetRef.id === 'chair',
    );
    if (!idB) throw new Error('expected a second placed chair (B)');
    const transformB = afterSecond.objects[idB].transform;

    await page.evaluate(() => window.__shelves?.frameSettled());
    const bothPlacedGeometries = await page.evaluate(
      () => window.__shelves?.getMemory()?.geometries,
    );

    // The actual assertion this test exists for: a SECOND instance of the SAME curated asset
    // must add ZERO new SHARED-TEMPLATE geometries - `clone(true)` shares the cached template's
    // geometry/material references (see library/assets.ts's module header). It still adds a
    // small, fixed, PER-INSTANCE cost unrelated to the template: `scene/PlacedObjects.tsx` mounts
    // `SelectionFootprint` + `RotateRing` (P5) + `DimensionLines` + `ClearanceHints` + `SnapFlash`
    // (P6) for every placed object now (all toggled via `visible`, never conditionally mounted -
    // see `SelectionFootprint.tsx`'s header comment for why), all always-JSX-declarative
    // geometries regardless of asset type. Empirically measured (not hand-counted from source,
    // since drei's `<Line>`/`<Html>` internals aren't all 1:1 with `gl.info.memory.geometries`
    // entries) as a stable, deterministic +12 per placed object - confirmed identical across
    // repeated runs - after P6 landed; was +3 (`SelectionFootprint`'s fill plane + border line,
    // `RotateRing`'s torus) before P6's three new components. Re-measure this constant if a
    // future phase adds or removes another always-mounted per-object decoration.
    const PER_INSTANCE_DECORATION_GEOMETRY_COUNT = 12;
    expect(
      bothPlacedGeometries,
      'a second instance of the same curated asset must only add its own footprint/rotate-ring decoration, not a duplicate of the shared template',
    ).toBe(geometriesAfterA + PER_INSTANCE_DECORATION_GEOMETRY_COUNT);

    // Re-select A via a real pointer click ON ITS SEAT (interaction/machines/place.ts's
    // `computeRawPose` positions a wall-mounted object's group at local y=0, its BASE - the click
    // point originally used to PLACE it, reused verbatim, would land in the empty space between
    // the chair's four corner legs, missing all geometry and deselecting instead of reselecting.
    // `CHAIR_SEAT_HEIGHT` below targets scripts/make-library.ts's buildChair() seat panel, which
    // (unlike the corner legs) spans the chair's FULL width/depth footprint at local (x=0,z=0) -
    // a pure Y-axis rotation (this object's wall-mount yaw) leaves that vertical column fixed, so
    // this is yaw-invariant, mirroring parametric-placement.spec.ts's shelvingUnit grab-point
    // precedent (same rationale, same trick, different generator's known internal geometry).
    await clickWorldPoint(page, seatGrabWorld(transformA));
    await page.evaluate(() => window.__shelves?.frameSettled());
    expect(await selectedId(page)).toBe(idA);
    await deleteSelectedObject(page);

    const afterDeleteA = await getDoc(page);
    expect(afterDeleteA.objects[idA]).toBeUndefined();
    expect(afterDeleteA.objects[idB]).toBeDefined();

    // The refcounting invariant this whole test exists to guard: B's clone still references the
    // SAME shared template geometries A's clone did - deleting A alone must NOT dispose them (must
    // not drop back to the pre-placement baseline). Deleting A's `PlacedObjectEntry` also disposes
    // A's own always-mounted per-object decorations (r3f/this module's own cleanup effects free
    // them on unmount), so SOME geometries are freed - just not down to a bare template-less state.
    // Deliberately asserted as a RANGE, not an exact `bothPlacedGeometries - N`: the precise
    // per-instance decoration cost on delete isn't a single clean constant across every one of
    // DimensionLines/ClearanceHints/SnapFlash/SelectionFootprint/RotateRing's own internal
    // lifecycles (e.g. ClearanceHints' ray recompute is itself keyed partly on selection), so
    // pinning an exact number here would be asserting an implementation detail this test doesn't
    // actually care about, not the real invariant. The real invariant - some but not all decoration
    // geometry is freed, and the shared template specifically is NOT - is exactly what the two
    // inequalities below check; the FINAL assertion later (both instances deleted -> exact baseline)
    // is what proves complete cleanup, with implementation-detail-free precision.
    const geometriesAfterDeleteA = await page.evaluate(
      () => window.__shelves?.getMemory()?.geometries,
    );
    expect(
      geometriesAfterDeleteA,
      'deleting A must free at least some of its own per-instance decoration geometry',
    ).toBeLessThan(bothPlacedGeometries);
    expect(
      geometriesAfterDeleteA,
      "the surviving instance (B)'s shared template geometry must still be resident, not dropped to the pre-placement baseline",
    ).toBeGreaterThan(baseline);

    // Re-select B (deleting A cleared the selection - see state/commands.ts's undo-invariant doc
    // on commands restoring selectedId only on undo, not on a fresh delete) and delete it too.
    await clickWorldPoint(page, seatGrabWorld(transformB));
    await page.evaluate(() => window.__shelves?.frameSettled());
    expect(await selectedId(page)).toBe(idB);
    await deleteSelectedObject(page);

    const afterDeleteB = await getDoc(page);
    expect(afterDeleteB.objects[idA]).toBeUndefined();
    expect(afterDeleteB.objects[idB]).toBeUndefined();

    // Last reference released - NOW the shared geometries must actually be disposed, returning
    // exactly to the pre-placement baseline (mirrors parametric-placement.spec.ts's "place-then-
    // delete... returns to baseline" pattern, for the shared-instance case specifically).
    await page.waitForFunction(
      (b) => (window.__shelves?.getMemory()?.geometries ?? -1) === b,
      baseline,
    );
    const geometriesAfterDeleteB = await page.evaluate(
      () => window.__shelves?.getMemory()?.geometries,
    );
    expect(geometriesAfterDeleteB).toBe(baseline);

    expect(consoleErrors).toEqual([]);
  });
});
