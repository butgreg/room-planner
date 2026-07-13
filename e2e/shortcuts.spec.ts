import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page, test } from '@playwright/test';
import { PerspectiveCamera, Quaternion, Vector3 } from 'three';

// P6 acceptance criterion (see the plan's Build order / Verification sections, "Polish +
// portability" and the "Keyboard map" line): the full keyboard map from `src/app/shortcuts.ts`,
// driven through REAL `page.keyboard.press()` calls (not store-import fallbacks - unlike
// parametric-placement.spec.ts's P3-era undo/redo dispatch, this shortcut wiring already exists
// and is exactly what this spec exists to exercise end-to-end).
//
// Follows this repo's established e2e conventions: the small `-e2e` fixture variant, real pointer
// events, waits only through the window.__shelves seam / genuine Playwright locator polling -
// never waitForTimeout.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(__dirname, '../fixtures');
const FIXTURE_FILENAME = 'room-textured-e2e.glb';

// Matches scripts/make-fixtures.ts's ROOM_DEPTH (see fixtures/manifest.json's `room` block).
const ROOM_DEPTH = 3;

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

const CAMERA_POSITION = new Vector3(4, 3, 4);
const CAMERA_TARGET = new Vector3(0, 0, 0);
const CAMERA_FOV_DEG = 50;
const CAMERA_NEAR = 0.01;
const CAMERA_FAR = 1000;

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
 * Everything `app/shortcuts.ts` touches that `window.__shelves` doesn't expose (`tool`, `prefs`,
 * `ui`, `history.past.length`, `selection`) - the same dynamic-in-page-import-of-the-real-store
 * fallback every sibling spec already uses for store state the seam doesn't cover (see
 * measure-calibrate.spec.ts's `setActiveTool` doc comment for the established precedent). This is
 * read-only (a snapshot), never a dispatch - every action in this file goes through a real
 * `page.keyboard.press()`, which is the actual thing under test.
 */
async function getShortcutRelevantState(page: Page) {
  return page.evaluate(async () => {
    const { useStore } = await import('/src/state/store.ts');
    const s = useStore.getState();
    return {
      activeTool: s.tool.activeTool,
      selectedId: s.selection.selectedId,
      gridVisible: s.prefs.gridVisible,
      xray: s.prefs.xray,
      shortcutOverlayOpen: s.ui.shortcutOverlayOpen,
      historyPastLength: s.history.past.length,
      canRedo: s.history.canRedo,
    };
  });
}

async function placeViaCatalog(page: Page, typeId: string, world: Vector3): Promise<void> {
  await page.getByTestId('tool-add').click();
  await page.getByTestId(`catalog-card-${typeId}`).click();
  await clickWorldPoint(page, world);
  await page.evaluate(() => window.__shelves?.frameSettled());
}

async function loadFixture(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(() => window.__shelves?.ready());
  await page.getByTestId('scan-file-input').setInputFiles(path.join(fixturesDir, FIXTURE_FILENAME));
  await page.evaluate(() => window.__shelves?.ready());
}

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(String(err)));
  return errors;
}

test.describe('keyboard shortcuts (P6)', () => {
  test('V / M / A switch the active tool', async ({ page }) => {
    const consoleErrors = trackConsoleErrors(page);
    await loadFixture(page);

    expect((await getShortcutRelevantState(page)).activeTool).toBe('select');

    await page.keyboard.press('m');
    expect((await getShortcutRelevantState(page)).activeTool).toBe('measure');

    await page.keyboard.press('a');
    expect((await getShortcutRelevantState(page)).activeTool).toBe('place');

    await page.keyboard.press('v');
    expect((await getShortcutRelevantState(page)).activeTool).toBe('select');

    expect(consoleErrors).toEqual([]);
  });

  test('Del deletes the selected object', async ({ page }) => {
    const consoleErrors = trackConsoleErrors(page);
    await loadFixture(page);
    const normalization = await getNormalization(page);
    await placeViaCatalog(
      page,
      'shelvingUnit',
      localToWorld(new Vector3(1.0, 1.0, ROOM_DEPTH), normalization),
    );

    const before = await getDoc(page);
    const objectId = Object.keys(before.objects)[0];
    expect(objectId).toBeTruthy();
    expect((await getShortcutRelevantState(page)).selectedId).toBe(objectId);

    await page.keyboard.press('Delete');
    await page.evaluate(() => window.__shelves?.frameSettled());

    const after = await getDoc(page);
    expect(after.objects[objectId as string]).toBeUndefined();
    expect((await getShortcutRelevantState(page)).selectedId).toBeNull();

    expect(consoleErrors).toEqual([]);
  });

  test('Ctrl+Z / Ctrl+Shift+Z undo and redo a placement', async ({ page }) => {
    const consoleErrors = trackConsoleErrors(page);
    await loadFixture(page);
    const normalization = await getNormalization(page);

    const before = await getDoc(page);
    expect(Object.keys(before.objects)).toHaveLength(0);
    const historyBefore = (await getShortcutRelevantState(page)).historyPastLength;

    await placeViaCatalog(
      page,
      'shelvingUnit',
      localToWorld(new Vector3(1.0, 1.0, ROOM_DEPTH), normalization),
    );
    const afterPlace = await getDoc(page);
    const objectId = Object.keys(afterPlace.objects).find((id) => !(id in before.objects));
    if (!objectId) throw new Error('expected a placed shelvingUnit');
    expect((await getShortcutRelevantState(page)).historyPastLength).toBe(historyBefore + 1);

    // Codes (KeyZ), not literal characters (Z), throughout this file's Ctrl combos: Playwright's
    // `press('Z')` auto-injects Shift to produce the uppercase character, which would make
    // `Control+Z` indistinguishable from `Control+Shift+Z` - using `KeyZ`/`KeyD` with explicit
    // modifiers avoids that ambiguity and matches exactly what `app/shortcuts.ts` actually
    // branches on (`e.key.toLowerCase() === 'z'` plus `e.shiftKey`).
    await page.keyboard.press('Control+KeyZ');
    await page.evaluate(() => window.__shelves?.frameSettled());
    const afterUndo = await getDoc(page);
    expect(afterUndo.objects[objectId]).toBeUndefined();
    expect(await getDoc(page)).toEqual(before);
    expect((await getShortcutRelevantState(page)).historyPastLength).toBe(historyBefore);

    await page.keyboard.press('Control+Shift+KeyZ');
    await page.evaluate(() => window.__shelves?.frameSettled());
    const afterRedo = await getDoc(page);
    expect(afterRedo.objects[objectId]).toEqual(afterPlace.objects[objectId]);
    expect((await getShortcutRelevantState(page)).historyPastLength).toBe(historyBefore + 1);

    expect(consoleErrors).toEqual([]);
  });

  test('Ctrl+D duplicates the selected object with the same typeId and params', async ({
    page,
  }) => {
    const consoleErrors = trackConsoleErrors(page);
    await loadFixture(page);
    const normalization = await getNormalization(page);
    await placeViaCatalog(
      page,
      'shelvingUnit',
      localToWorld(new Vector3(1.0, 1.0, ROOM_DEPTH), normalization),
    );

    const before = await getDoc(page);
    const originalId = Object.keys(before.objects)[0];
    if (!originalId) throw new Error('expected a placed shelvingUnit');
    const original = before.objects[originalId];

    await page.keyboard.press('Control+KeyD');
    await page.evaluate(() => window.__shelves?.frameSettled());

    const after = await getDoc(page);
    const newIds = Object.keys(after.objects).filter((id) => id !== originalId);
    expect(newIds).toHaveLength(1);
    const duplicate = after.objects[newIds[0] as string];

    expect(duplicate.kind).toBe('parametric');
    expect(duplicate.typeId).toBe(original.typeId);
    expect(duplicate.params).toEqual(original.params);
    // duplicateObject offsets the copy by a small fixed XZ amount (+0.15/+0.15, see
    // state/store.ts's `duplicateObject`) so it never lands exactly on top of the original.
    expect(duplicate.transform.position[0]).toBeCloseTo(original.transform.position[0] + 0.15, 6);
    expect(duplicate.transform.position[2]).toBeCloseTo(original.transform.position[2] + 0.15, 6);

    // The new copy is selected, not the original (state/store.ts's `addObject`).
    expect((await getShortcutRelevantState(page)).selectedId).toBe(newIds[0]);

    expect(consoleErrors).toEqual([]);
  });

  test('G toggles the grid; T toggles scan x-ray', async ({ page }) => {
    const consoleErrors = trackConsoleErrors(page);
    await loadFixture(page);

    const initial = await getShortcutRelevantState(page);
    expect(initial.gridVisible).toBe(true); // prefs.gridVisible defaults to true (state/store.ts)
    expect(initial.xray).toBe(false);

    await page.keyboard.press('g');
    expect((await getShortcutRelevantState(page)).gridVisible).toBe(false);
    await page.keyboard.press('g');
    expect((await getShortcutRelevantState(page)).gridVisible).toBe(true);

    await page.keyboard.press('t');
    expect((await getShortcutRelevantState(page)).xray).toBe(true);
    await page.keyboard.press('t');
    expect((await getShortcutRelevantState(page)).xray).toBe(false);

    // The real ToolRail button drives the exact same store action - both real triggers the plan
    // calls for (`T` key / `tool-xray` button) actually work, not just the key.
    await page.getByTestId('tool-xray').click();
    expect((await getShortcutRelevantState(page)).xray).toBe(true);

    expect(consoleErrors).toEqual([]);
  });

  test('? opens and closes the shortcut overlay (both via ? again and the close button)', async ({
    page,
  }) => {
    const consoleErrors = trackConsoleErrors(page);
    await loadFixture(page);

    expect((await getShortcutRelevantState(page)).shortcutOverlayOpen).toBe(false);
    await expect(page.getByTestId('shortcut-overlay')).toHaveCount(0);

    await page.keyboard.press('?');
    expect((await getShortcutRelevantState(page)).shortcutOverlayOpen).toBe(true);
    await expect(page.getByTestId('shortcut-overlay')).toBeVisible();

    // Pressing `?` again must CLOSE it (a real toggle, from a real user's perspective) - not
    // reopen or no-op. See this task's report for the real bug found and fixed here: before the
    // fix, `ui/ShortcutOverlay.tsx`'s own capture-phase Escape/`?` handler closed the overlay
    // first, but `app/shortcuts.ts`'s bubble-phase window handler then ran on the SAME keydown
    // event and re-toggled it back open, since it read `ui.shortcutOverlayOpen` fresh (already
    // flipped to false by the capture-phase handler) and negated it again.
    await page.keyboard.press('?');
    expect((await getShortcutRelevantState(page)).shortcutOverlayOpen).toBe(false);
    await expect(page.getByTestId('shortcut-overlay')).toHaveCount(0);

    // The explicit close button too (a distinct, non-keyboard trigger).
    await page.keyboard.press('?');
    await expect(page.getByTestId('shortcut-overlay')).toBeVisible();
    await page.getByTestId('shortcut-overlay-close').click();
    expect((await getShortcutRelevantState(page)).shortcutOverlayOpen).toBe(false);
    await expect(page.getByTestId('shortcut-overlay')).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
  });

  test('arrow-key nudge moves the selected object by exactly 0.01m (0.10m with Shift), coalescing rapid presses into one history entry per axis', async ({
    page,
  }) => {
    const consoleErrors = trackConsoleErrors(page);
    await loadFixture(page);
    const normalization = await getNormalization(page);
    await placeViaCatalog(
      page,
      'shelvingUnit',
      localToWorld(new Vector3(1.0, 1.0, ROOM_DEPTH), normalization),
    );

    const placed = await getDoc(page);
    const objectId = Object.keys(placed.objects)[0];
    if (!objectId) throw new Error('expected a placed shelvingUnit');
    const origin = placed.objects[objectId].transform.position as [number, number, number];
    const historyBeforeNudges = (await getShortcutRelevantState(page)).historyPastLength;

    await test.step('four RAPID x-axis presses (3 plain + 1 shifted) coalesce into ONE history entry (mergeKey window)', async () => {
      // Fired back-to-back with NO frameSettled()/evaluate() round trips interleaved between ANY
      // of the individual key presses - `state/store.ts`'s `execute()` timestamps each command
      // with the real `Date.now()` at dispatch time (by design: real keystrokes, real wall-clock
      // merging - see state/history.ts's `MERGE_WINDOW_MS` doc comment), so the presses that must
      // land within the SAME 1s merge window need to actually happen close together in real time.
      // FLAKE FOUND AND FIXED HERE, TWICE (see this task's report): the first version of this test
      // interleaved a `frameSettled()` + two `page.evaluate()` round trips between every single
      // keypress, which occasionally pushed a later press's timestamp past the 1s window under
      // ordinary CI/webServer scheduling jitter (observed directly: 4 entries instead of 3). A
      // second version fixed the worst of it but still read intermediate state (one evaluate
      // round trip) between the FIRST press and the rest - which reproduced the identical failure
      // mode again under a full, all-31-spec suite run's heavier system load (observed directly:
      // 3 entries instead of 2 that time). The only fully robust fix is what's below: every press
      // in the merge group fires with zero awaited round trips between them, and state is read
      // exactly once, after the whole group - this removes the dependency on inter-call latency
      // entirely, regardless of how loaded the system is, while still exercising the exact same
      // product behavior a real user's rapid key-tapping would.
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.down('Shift');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.up('Shift');
      await page.evaluate(() => window.__shelves?.frameSettled());
      const doc = await getDoc(page);
      const pos = doc.objects[objectId].transform.position;
      // 3 plain presses @0.01m each, plus 1 shifted press @0.10m = 3*0.01 + 0.10 = 0.13m net.
      expect(pos[0]).toBeCloseTo(origin[0] + 0.13, 6);
      expect(pos[1]).toBeCloseTo(origin[1], 6);
      expect(pos[2]).toBeCloseTo(origin[2], 6);
      // Exactly ONE new history entry beyond the pre-nudge baseline - the mergeKey
      // (`nudge:${id}:x`) coalesces same-axis repeats within the 1s window (state/history.ts).
      expect((await getShortcutRelevantState(page)).historyPastLength).toBe(
        historyBeforeNudges + 1,
      );
    });

    await test.step('a DIFFERENT axis (ArrowDown, +z) starts a NEW history entry, not merged with the x-axis one', async () => {
      await page.keyboard.press('ArrowDown');
      await page.evaluate(() => window.__shelves?.frameSettled());
      const doc = await getDoc(page);
      const pos = doc.objects[objectId].transform.position;
      expect(pos[0]).toBeCloseTo(origin[0] + 0.13, 6); // unchanged
      expect(pos[2]).toBeCloseTo(origin[2] + 0.01, 6);
      expect((await getShortcutRelevantState(page)).historyPastLength).toBe(
        historyBeforeNudges + 2,
      );
    });

    expect(consoleErrors).toEqual([]);
  });

  test('shortcuts no-op while focus is in a text input', async ({ page }) => {
    const consoleErrors = trackConsoleErrors(page);
    await loadFixture(page);

    const before = await getShortcutRelevantState(page);
    expect(before.gridVisible).toBe(true);

    // A real text input: the project name field, edited via the real UI (project-name ->
    // project-name-input, same as persistence.spec.ts's `renameProjectViaUI`).
    await page.getByTestId('project-name').click();
    const input = page.getByTestId('project-name-input');
    await expect(input).toBeFocused();

    // Typing "g" (and every other shortcut letter this spec covers) into the field must type the
    // literal character, never toggle the grid, switch tools, etc. - `app/shortcuts.ts`'s
    // `isTypingTarget` guard exists exactly for this.
    await input.pressSequentially('g v m a t');
    expect(await input.inputValue()).toBe('g v m a t');

    const after = await getShortcutRelevantState(page);
    expect(after.gridVisible).toBe(before.gridVisible);
    expect(after.xray).toBe(before.xray);
    expect(after.activeTool).toBe(before.activeTool);

    await input.press('Escape'); // cancels the rename edit (ProjectNameField's own handler)
    expect(consoleErrors).toEqual([]);
  });
});
