import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import { newObjectId } from '@/core/ids';
import type {
  CameraState,
  DisplayUnit,
  Measurement,
  ParamValues,
  PlacedObject,
  ScanInfo,
  ScanNormalization,
  SceneDoc,
  Transform,
} from '@/core/types';
import { SCENE_SCHEMA_VERSION } from '@/core/types';
import { getAssetBlob, putAssetBlob } from '@/persistence/assetBlobs';
import { flushAutosave } from '@/persistence/autosave';
import { setMeta } from '@/persistence/db';
import {
  createProject,
  loadProject,
  renameProject as renameProjectRow,
} from '@/persistence/projects';
import { disposeScan } from '@/scan/assets';
import type { IngestProgress } from '@/scan/pipeline/ingest';
import { ingestScanFile, restoreScan } from '@/scan/pipeline/ingest';
import type { Command } from './commands';
import {
  applyCommand,
  createMeasurementCommand,
  createObjectCommand,
  deleteMeasurementCommand,
  deleteObjectCommand,
  renameMeasurementCommand,
  updateObjectCommand,
} from './commands';
import type { HistoryEntry, HistoryStack } from './history';
import { createHistoryStack, popRedo, popUndo, pushEntry } from './history';

export type ToolMode = 'select' | 'measure' | 'calibrate' | 'level' | 'place';

interface DocSlice {
  scan: ScanInfo | null;
  /** Key into the scan/assets.ts registry for `scan`'s THREE objects. Never itself a THREE object. */
  scanId: string | null;
  objects: Record<string, PlacedObject>;
  objectOrder: string[];
  measurements: Record<string, Measurement>;
  camera: CameraState | null;
}

export type ScanLoadStatus = 'idle' | 'loading' | 'error';

interface ScanLoadSlice {
  status: ScanLoadStatus;
  progress: IngestProgress | null;
  error: string | null;
}

interface ProjectSlice {
  projectId: string | null;
  projectName: string;
  saveState: 'saved' | 'saving' | 'dirty';
  /**
   * `'pending'` until `persistence/bootstrap.ts`'s `restoreLastProject()` has settled (either it
   * restored a project, found none to restore, or failed) - `'ready'` after. Exists so
   * `app/testHook.ts`'s `ready()` can wait for boot-reopen to finish instead of racing it.
   */
  bootStatus: 'pending' | 'ready';
  /**
   * Bumped synchronously at the start of every `newProject`/`openProject` call, before any
   * `await`. Each call captures its own token and re-checks it against `project.switchToken`
   * after every await - if it no longer matches, a later switch has superseded this one, so the
   * stale call disposes anything it already registered and returns without touching `doc`/
   * `project`/`meta.lastProjectId`. Without this, two overlapping switches (e.g. a double-click
   * on two different "Open" entries) race on which one's `set()` lands last, independent of
   * which one the user actually clicked last, and can leak the loser's registered scan geometry
   * (CLAUDE.md invariant #6).
   */
  switchToken: number;
}

interface SelectionSlice {
  selectedId: string | null;
  hoveredId: string | null;
}

interface ToolSlice {
  activeTool: ToolMode;
}

/** An axis-aligned clipping plane's live state (P6 clipping tool). `position` is the meters
 * coordinate along `axis` at which the plane sits; everything on the positive side of `axis` is
 * clipped away (see `scene/ClippingTool.tsx` for the exact `THREE.Plane` this produces). */
export interface ClippingPrefs {
  axis: 'x' | 'y' | 'z';
  position: number;
  enabled: boolean;
}

interface PrefsSlice {
  unit: DisplayUnit;
  snapGrid: number | null;
  snapRotation: boolean;
  gridVisible: boolean;
  /** Scan x-ray toggle (`T` key / ToolRail button, P6) - true renders the scan translucent so
   * placed objects/measurements behind it stay visible. Lives in `prefs`, not `doc`, since it's a
   * session viewing preference, not document content. */
  xray: boolean;
  /** The clipping tool's current plane (P6) - `null` until the user has ever configured one (no
   * clipping applied). Like `xray`, this is a session viewing preference, not document content,
   * so it lives in `prefs` and is never persisted/undoable. `scene/ClippingTool.tsx` reads this
   * and applies/removes the corresponding `THREE.Plane` from the renderer's clipping planes. */
  clipping: ClippingPrefs | null;
}

/**
 * UI-only, cross-component visibility state that has no doc/undo semantics but needs to be
 * readable from outside the component that owns it - specifically, `scene/InteractionController.
 * tsx`'s Esc cascade (`interaction/gestures.ts`'s `nextEscTarget`) needs to know whether the
 * catalog drawer is open, and it lives outside `ui/App.tsx`'s own component tree. Previously
 * `catalogOpen` was local `useState` in `App.tsx` (P3-era, before this cascade target existed) -
 * P6 lifts it here so both `ui/CatalogDrawer.tsx` and `scene/InteractionController.tsx` share one
 * source of truth. `shortcutOverlayOpen` is here for the same "more than one place cares" reason:
 * `app/shortcuts.ts`'s `?` key opens it, `ui/ShortcutOverlay.tsx` renders it.
 */
interface UiSlice {
  catalogOpen: boolean;
  shortcutOverlayOpen: boolean;
}

/**
 * Session-only undo/redo stack (never persisted - see `persistence/`'s serialize path,
 * which only ever reads `doc`). `canUndo`/`canRedo` are kept as plain booleans alongside
 * `past`/`future` so UI (e.g. the top bar's undo/redo buttons) can select just those two
 * flags without re-deriving them from array lengths on every render.
 */
interface HistorySlice extends HistoryStack {
  canUndo: boolean;
  canRedo: boolean;
}

export interface StoreState {
  doc: DocSlice;
  project: ProjectSlice;
  selection: SelectionSlice;
  tool: ToolSlice;
  prefs: PrefsSlice;
  ui: UiSlice;
  scanLoad: ScanLoadSlice;
  history: HistorySlice;

  setSelected(id: string | null): void;
  setHovered(id: string | null): void;
  setActiveTool(tool: ToolMode): void;
  setUnit(unit: DisplayUnit): void;
  setGridVisible(gridVisible: boolean): void;
  setXray(xray: boolean): void;
  /** Sets/replaces/clears the clipping tool's plane. Pass `null` to remove clipping entirely
   * (distinct from `{ ..., enabled: false }`, which keeps the configured plane around - e.g. a
   * slider position - but stops applying it). */
  setClipping(clipping: ClippingPrefs | null): void;
  setCatalogOpen(catalogOpen: boolean): void;
  setShortcutOverlayOpen(shortcutOverlayOpen: boolean): void;
  loadScan(file: File): Promise<void>;
  clearScanError(): void;
  /**
   * Updates only `doc.scan.normalization` - the calibrate/level tools (`interaction/machines/
   * calibrate.ts` and `level.ts`, applied via `scene/InteractionController.tsx`) recompute this
   * after the user re-picks reference points. This intentionally bypasses `execute`/undo-redo:
   * CLAUDE.md's undo invariant scopes the command-history requirement to the `objects` and
   * `measurements` doc slices, not scan metadata. No-op if no scan is loaded.
   */
  setScanNormalization(normalization: ScanNormalization): void;

  /**
   * Sets `doc.camera` directly - like `setScanNormalization`, this bypasses `execute`/undo-redo.
   * Camera state is UI convenience state for boot-restore framing, not part of the undo
   * invariant's scope (CLAUDE.md invariant #5 only covers `objects`/`measurements`).
   */
  setCamera(camera: CameraState): void;

  /**
   * Flushes any pending autosave for the CURRENTLY open project first (so an edit still sitting
   * inside the 800ms debounce window is never silently dropped by the switch - see
   * `persistence/autosave.ts`'s `flushAutosave` doc comment), then resets `doc` to a fresh empty
   * `SceneDoc`, disposing any currently-registered scan first (exactly like `loadScan` does for
   * scan replacement), creates a new project row, and resets `history`/`selection`/`tool` to
   * their initial states. Persists the new project as `meta.lastProjectId` so the next boot
   * resumes here.
   */
  newProject(name?: string): Promise<void>;
  /**
   * Flushes any pending autosave for the CURRENTLY open project first (same rationale as
   * `newProject`), then loads a previously-saved project by id, disposes any currently-registered
   * scan, rebuilds the THREE scan (if the project has one) from its persisted asset blob via
   * `restoreScan`, and resets `history`/`selection` to their initial states. No-op if `id` no
   * longer exists. Persists `id` as `meta.lastProjectId` so the next boot resumes here.
   */
  openProject(id: string): Promise<void>;
  /** Renames the current project in both the store and its persisted row. No-op if no project
   * is open yet. */
  renameProject(name: string): Promise<void>;

  /**
   * The only sanctioned way to mutate `doc.objects`/`doc.measurements`. `selectionAfter`
   * is optional: omit it to leave `selection.selectedId` unchanged, pass `null` to
   * deselect, or pass an id to select it - this becomes `selection.selectedId` immediately
   * and is what undo/redo restore. `now` defaults to `Date.now()` and only exists so
   * callers (and tests) can control merge-window (`mergeKey`) coalescing deterministically.
   */
  execute(command: Command, selectionAfter?: string | null, now?: number): void;
  undo(): void;
  redo(): void;

  /** Dispatch helpers: build the right command and `execute` it, so no caller ever
   * touches `doc.measurements` directly. Selects the new measurement on create; on
   * delete, deselects only if the deleted measurement was the selected one. */
  addMeasurement(measurement: Measurement): void;
  removeMeasurement(id: string): void;
  /** Same-id renames within 1s coalesce into a single history entry (see `commands.ts`'s
   * `renameMeasurementCommand`). Selection is left unchanged. */
  renameMeasurement(id: string, name: string | undefined, now?: number): void;

  /** Dispatch helpers: build the right command and `execute` it, so no caller ever touches
   * `doc.objects`/`doc.objectOrder` directly. */

  /** Appends to `doc.objectOrder` and selects the new object. */
  addObject(object: PlacedObject): void;
  /** Removes from `doc.objects`/`doc.objectOrder`; deselects only if the removed object was
   * selected. Undo re-inserts at the original `objectOrder` index. */
  removeObject(id: string): void;
  /** Clones the object at a small fixed XZ offset (+0.15/+0.15, same height/mount/rotation),
   * appends it via the same `createObjectCommand` path `addObject` uses (a real, undoable
   * creation, not a bypass), and selects the new copy. No-op if `id` doesn't exist. Shared by
   * `ui/Inspector.tsx`'s duplicate button and `app/shortcuts.ts`'s `Ctrl+D`. */
  duplicateObject(id: string): void;
  /**
   * Commits a move/rotate gesture's net transform as a single history entry - callers
   * (`scene/InteractionController.tsx`) must call this once at pointerup with the pre-drag
   * snapshot as `before`, never during `pointermove`. `mergeKey` is optional: omit it for
   * gesture commits, pass one (e.g. from a typed Placement field) to coalesce retypes within
   * 1s the same way `renameMeasurement` does.
   */
  updateObjectTransform(id: string, before: Transform, after: Transform, mergeKey?: string): void;
  /** Commits the Inspector ParamForm's typed param edits. Repeated commits for the same
   * object within 1s coalesce into a single history entry. No-op on non-parametric objects. */
  updateObjectParams(id: string, before: ParamValues, after: ParamValues): void;
}

const initialDoc: DocSlice = {
  scan: null,
  scanId: null,
  objects: {},
  objectOrder: [],
  measurements: {},
  camera: null,
};

export function docToSceneDoc(doc: DocSlice): SceneDoc {
  return {
    schemaVersion: SCENE_SCHEMA_VERSION,
    scan: doc.scan,
    objects: doc.objectOrder.map((id) => doc.objects[id]).filter((o): o is PlacedObject => !!o),
    measurements: Object.values(doc.measurements),
    camera: doc.camera,
  };
}

export const useStore = create<StoreState>()(
  subscribeWithSelector((set, get) => ({
    doc: initialDoc,
    project: {
      projectId: null,
      projectName: 'Untitled project',
      saveState: 'saved',
      bootStatus: 'pending',
      switchToken: 0,
    },
    selection: {
      selectedId: null,
      hoveredId: null,
    },
    tool: {
      activeTool: 'select',
    },
    prefs: {
      unit: 'm',
      snapGrid: null,
      snapRotation: true,
      gridVisible: true,
      xray: false,
      clipping: null,
    },
    ui: {
      catalogOpen: false,
      shortcutOverlayOpen: false,
    },
    scanLoad: {
      status: 'idle',
      progress: null,
      error: null,
    },
    history: { ...createHistoryStack(), canUndo: false, canRedo: false },

    setSelected(id) {
      set((s) => ({ selection: { ...s.selection, selectedId: id } }));
    },
    setHovered(id) {
      set((s) => ({ selection: { ...s.selection, hoveredId: id } }));
    },
    setActiveTool(activeTool) {
      set((s) => ({ tool: { ...s.tool, activeTool } }));
    },
    setUnit(unit) {
      set((s) => ({ prefs: { ...s.prefs, unit } }));
    },
    setGridVisible(gridVisible) {
      set((s) => ({ prefs: { ...s.prefs, gridVisible } }));
    },
    setXray(xray) {
      set((s) => ({ prefs: { ...s.prefs, xray } }));
    },
    setClipping(clipping) {
      set((s) => ({ prefs: { ...s.prefs, clipping } }));
    },
    setCatalogOpen(catalogOpen) {
      set((s) => ({ ui: { ...s.ui, catalogOpen } }));
    },
    setShortcutOverlayOpen(shortcutOverlayOpen) {
      set((s) => ({ ui: { ...s.ui, shortcutOverlayOpen } }));
    },
    async loadScan(file) {
      set(() => ({
        scanLoad: { status: 'loading', progress: { stage: 'read', fraction: null }, error: null },
      }));
      try {
        const { scanId, info } = await ingestScanFile(file, (progress) => {
          set(() => ({ scanLoad: { status: 'loading', progress, error: null } }));
        });
        // The previous scan (if any) must not be clobbered until the new one has fully
        // succeeded - only dispose it here, after ingest resolves without throwing.
        set((s) => {
          const previousScanId = s.doc.scanId;
          if (previousScanId && previousScanId !== scanId) {
            disposeScan(previousScanId);
          }
          return {
            doc: { ...s.doc, scan: info, scanId },
            scanLoad: { status: 'idle', progress: null, error: null },
          };
        });
        // Fire-and-forget: boot-reopen/openProject need the raw bytes later to rebuild the scan,
        // but writing them must never block the scan from displaying now.
        putAssetBlob(info.assetId, file).catch((err) => {
          console.error('Failed to persist scan asset blob', err);
        });
      } catch (err) {
        set(() => ({
          scanLoad: {
            status: 'error',
            progress: null,
            error: err instanceof Error ? err.message : String(err),
          },
        }));
      }
    },
    clearScanError() {
      set((s) => ({ scanLoad: { ...s.scanLoad, status: 'idle', error: null } }));
    },
    setScanNormalization(normalization) {
      set((s) => (s.doc.scan ? { doc: { ...s.doc, scan: { ...s.doc.scan, normalization } } } : s));
    },
    setCamera(camera) {
      set((s) => ({ doc: { ...s.doc, camera } }));
    },

    async newProject(name = 'Untitled project') {
      // Claim this switch. See `ProjectSlice.switchToken`'s doc comment: every await below
      // re-checks this before mutating anything, so a later-started switch (e.g. a fast
      // double-click through the "..." menu) always wins over an earlier, now-stale one.
      const token = get().project.switchToken + 1;
      set((s) => ({ project: { ...s.project, switchToken: token } }));

      // Flush before touching `doc`/`project` - flushAutosave reads state fresh, so it must run
      // while it still observes the OUTGOING project's id and doc, not the new one.
      await flushAutosave();
      if (get().project.switchToken !== token) return;

      const freshDoc: DocSlice = { ...initialDoc };
      const meta = await createProject(name, docToSceneDoc(freshDoc));
      if (get().project.switchToken !== token) return;

      // Dispose the outgoing scan only once this switch is confirmed to actually commit -
      // never before, and never for a switch a later one has already superseded.
      const previousScanId = get().doc.scanId;
      if (previousScanId) {
        disposeScan(previousScanId);
      }
      set((s) => ({
        doc: freshDoc,
        project: { ...s.project, projectId: meta.id, projectName: meta.name, saveState: 'saved' },
        selection: { selectedId: null, hoveredId: null },
        tool: { activeTool: 'select' },
        scanLoad: { status: 'idle', progress: null, error: null },
        history: { ...createHistoryStack(), canUndo: false, canRedo: false },
      }));
      await setMeta('lastProjectId', meta.id);
    },

    async openProject(id) {
      // See `newProject`'s comment on `switchToken` - identical guard, applied at every await.
      const token = get().project.switchToken + 1;
      set((s) => ({ project: { ...s.project, switchToken: token } }));

      const loaded = await loadProject(id);
      if (!loaded || get().project.switchToken !== token) return;

      // Flush before touching `doc`/`project`, same rationale as `newProject` - see that
      // action's flush call and `persistence/autosave.ts`'s `flushAutosave` doc comment.
      await flushAutosave();
      if (get().project.switchToken !== token) return;

      let scanId: string | null = null;
      if (loaded.scene.scan) {
        // Mirrors `loadScan`'s own ordering: rebuild the new scan BEFORE touching the outgoing
        // one, so a failed/corrupt rebuild never leaves the store pointing at an already-disposed
        // scan with the user's current project silently abandoned. Show the same staged overlay
        // `loadScan` uses (LoadingOverlay reads `scanLoad`) while this runs, since a full
        // re-parse + decimate + BVH build is real, non-trivial work, not instant.
        set(() => ({
          scanLoad: {
            status: 'loading',
            progress: { stage: 'normalize', fraction: null },
            error: null,
          },
        }));
        try {
          const blob = await getAssetBlob(loaded.scene.scan.assetId);
          if (blob) {
            const file = new File([blob], loaded.scene.scan.fileName);
            const restored = await restoreScan(file, loaded.scene.scan);
            scanId = restored.scanId;
          } else {
            console.error(
              `openProject: missing asset blob for scan ${loaded.scene.scan.assetId} (project ${id})`,
            );
          }
        } catch (err) {
          if (get().project.switchToken === token) {
            set(() => ({
              scanLoad: {
                status: 'error',
                progress: null,
                error: err instanceof Error ? err.message : String(err),
              },
            }));
          }
          // The switch failed: leave `doc`/`project` on the current (outgoing) project rather
          // than committing a half-updated state with no scan and a stale project id/name.
          return;
        }
      }

      if (get().project.switchToken !== token) {
        // A later switch has already taken over - don't orphan the scan this call just
        // registered (CLAUDE.md invariant #6: no leaked geometries).
        if (scanId) disposeScan(scanId);
        return;
      }

      const previousScanId = get().doc.scanId;
      if (previousScanId) {
        disposeScan(previousScanId);
      }

      const nextDoc: DocSlice = {
        scan: loaded.scene.scan,
        scanId,
        objects: Object.fromEntries(loaded.scene.objects.map((o) => [o.id, o])),
        objectOrder: loaded.scene.objects.map((o) => o.id),
        measurements: Object.fromEntries(loaded.scene.measurements.map((m) => [m.id, m])),
        camera: loaded.scene.camera,
      };
      set((s) => ({
        doc: nextDoc,
        project: {
          ...s.project,
          projectId: loaded.meta.id,
          projectName: loaded.meta.name,
          saveState: 'saved',
        },
        selection: { selectedId: null, hoveredId: null },
        scanLoad: { status: 'idle', progress: null, error: null },
        history: { ...createHistoryStack(), canUndo: false, canRedo: false },
      }));
      await setMeta('lastProjectId', loaded.meta.id);
    },

    async renameProject(name) {
      const projectId = get().project.projectId;
      set((s) => ({ project: { ...s.project, projectName: name } }));
      if (projectId) {
        await renameProjectRow(projectId, name);
      }
    },

    execute(command, selectionAfter, now = Date.now()) {
      set((s) => {
        const doc = applyCommand(s.doc, command, 'do');
        const selectionBefore = s.selection.selectedId;
        const resolvedSelectionAfter =
          selectionAfter === undefined ? selectionBefore : selectionAfter;
        const entry: HistoryEntry = {
          command,
          selectionBefore,
          selectionAfter: resolvedSelectionAfter,
          timestamp: now,
        };
        const nextStack = pushEntry({ past: s.history.past, future: s.history.future }, entry);
        return {
          doc,
          selection: { ...s.selection, selectedId: resolvedSelectionAfter },
          history: {
            past: nextStack.past,
            future: nextStack.future,
            canUndo: nextStack.past.length > 0,
            canRedo: nextStack.future.length > 0,
          },
        };
      });
    },
    undo() {
      set((s) => {
        const popped = popUndo({ past: s.history.past, future: s.history.future });
        if (!popped) return s;
        const doc = applyCommand(s.doc, popped.entry.command, 'undo');
        return {
          doc,
          selection: { ...s.selection, selectedId: popped.entry.selectionBefore },
          history: {
            past: popped.stack.past,
            future: popped.stack.future,
            canUndo: popped.stack.past.length > 0,
            canRedo: popped.stack.future.length > 0,
          },
        };
      });
    },
    redo() {
      set((s) => {
        const popped = popRedo({ past: s.history.past, future: s.history.future });
        if (!popped) return s;
        const doc = applyCommand(s.doc, popped.entry.command, 'do');
        return {
          doc,
          selection: { ...s.selection, selectedId: popped.entry.selectionAfter },
          history: {
            past: popped.stack.past,
            future: popped.stack.future,
            canUndo: popped.stack.past.length > 0,
            canRedo: popped.stack.future.length > 0,
          },
        };
      });
    },

    addMeasurement(measurement) {
      get().execute(createMeasurementCommand(measurement), measurement.id);
    },
    removeMeasurement(id) {
      const existing = get().doc.measurements[id];
      if (!existing) return;
      const currentSelected = get().selection.selectedId;
      get().execute(
        deleteMeasurementCommand(existing),
        currentSelected === id ? null : currentSelected,
      );
    },
    renameMeasurement(id, name, now) {
      const existing = get().doc.measurements[id];
      if (!existing) return;
      if (existing.name === name) return; // no-op: don't clutter history/dirty the project for nothing
      get().execute(renameMeasurementCommand(id, existing.name, name), undefined, now);
    },

    addObject(object) {
      get().execute(createObjectCommand(object), object.id);
    },
    removeObject(id) {
      const { doc, selection } = get();
      const existing = doc.objects[id];
      if (!existing) return;
      const index = doc.objectOrder.indexOf(id);
      get().execute(
        deleteObjectCommand(existing, index),
        selection.selectedId === id ? null : selection.selectedId,
      );
    },
    duplicateObject(id) {
      const existing = get().doc.objects[id];
      if (!existing) return;
      const position: PlacedObject['transform']['position'] = [
        existing.transform.position[0] + 0.15,
        existing.transform.position[1],
        existing.transform.position[2] + 0.15,
      ];
      const duplicated: PlacedObject = {
        ...existing,
        id: newObjectId(),
        name: `${existing.name} copy`,
        transform: { ...existing.transform, position },
      };
      get().addObject(duplicated);
    },
    updateObjectTransform(id, before, after, mergeKey) {
      const existing = get().doc.objects[id];
      if (!existing) return;
      // No-op guard: a drag that ends back at its exact pre-drag pose (e.g. dragged off and
      // snapped back onto the same grid cell) must not push a history entry, consume an undo
      // slot, or mark the project dirty for zero actual change.
      if (JSON.stringify(before) === JSON.stringify(after)) return;
      get().execute(updateObjectCommand(id, { transform: before }, { transform: after }, mergeKey));
    },
    updateObjectParams(id, before, after) {
      const existing = get().doc.objects[id];
      if (existing?.kind !== 'parametric') return;
      // Scope the mergeKey to exactly which param(s) changed, not just the object: otherwise
      // editing Width then Depth within the 1s merge window would coalesce into one history
      // entry and a single undo would silently revert both, not just the last-typed field.
      const changedKeys = Object.keys(after)
        .filter((key) => after[key] !== before[key])
        .sort()
        .join(',');
      get().execute(
        updateObjectCommand(
          id,
          { params: before },
          { params: after },
          `updateObjectParams:${id}:${changedKeys}`,
        ),
      );
    },
  })),
);
