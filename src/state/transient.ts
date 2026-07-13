import { createStore } from 'zustand/vanilla';
import type { AssetRef, Dims, ParamValues, Quat, Vec3 } from '@/core/types';

/** A raycast hit surfaced to the scene layer for cursor/snap-disc rendering, in the plain-data
 * shape transient state is allowed to hold (no THREE objects - see CLAUDE.md invariant #3). */
export interface TransientCursorHit {
  point: Vec3;
  normal: Vec3;
  valid: boolean;
}

/** Mirrors `interaction/snapping.ts`'s `SnapKind` in the plain-data shape transient state holds -
 * not imported from `interaction/` because that module only exports types meant for machines/
 * scene code to consume directly; re-declaring the 3-string union here avoids a needless
 * dependency edge and is exactly as type-safe (the union is closed and tiny). */
export type TransientSnapKind = 'wall' | 'object' | 'grid';

/** The placement tool's live ghost pose - written by `place.ts`'s `ghost` effect via
 * `scene/InteractionController.tsx`. `PlacementGhost.tsx` (rendering-engineer) reads this to
 * position/tint the preview mesh (accent, 50% opacity; red when `valid` is false). */
export interface TransientPlacementGhost {
  position: Vec3;
  rotation: Quat;
  mount: 'floor' | 'wall';
  valid: boolean;
  snappedTo: TransientSnapKind | null;
}

/** The select/move/rotate tool's live drag preview - written per-pointermove by
 * `selectMove.ts`'s `transient-move`/`transient-rotate` effects. Only ever set while
 * `isDragging` is true; the dragged object's own `Object3D` is mutated directly in the same
 * pointermove handler (60fps discipline - CLAUDE.md invariant #4), this is just what other
 * scene components (Inspector-via-transient, footprint highlight, dimension lines) read to stay
 * in sync without a React round trip. */
export interface TransientDragPose {
  objectId: string;
  position: Vec3;
  rotation: Quat;
  snappedTo: TransientSnapKind | null;
}

/**
 * What's currently armed to be placed - i.e. the catalog selection. This is a deliberate P3
 * placeholder seam: the catalog drawer (`ui/`) that lets a user pick a parametric def/asset
 * doesn't exist yet, so there's nowhere else for this to live yet. It's kept in `transient/`
 * rather than the main store because it's tool-armament state, not document state - once the
 * catalog drawer lands, it calls `transientStore.setState({ pendingPlacement: {...} })` (plus
 * `setActiveTool('place')`) when a card is clicked/dragged, and `scene/InteractionController.tsx`
 * reads it back out on every placement pointer-move/click without any other change needed here.
 * `boundingSize` is what `place.ts`'s ghost/snap logic needs (either
 * `parametric/registry.ts`'s `ParametricDef.boundingSize(params)`, resolved once at selection
 * time, or a library/uploaded asset's cached `dims`).
 */
export type PendingPlacementTemplate =
  | { kind: 'parametric'; name: string; typeId: string; params: ParamValues; boundingSize: Dims }
  | { kind: 'asset'; name: string; assetRef: AssetRef; boundingSize: Dims };

// High-frequency, per-frame values that must never round-trip through React.
// Written imperatively from pointer handlers / useFrame, read imperatively (getState/subscribe).
interface TransientState {
  // Select/move/rotate tool (P3, `interaction/machines/selectMove.ts`).
  isDragging: boolean;
  dragPose: TransientDragPose | null;

  // Place tool (P3, `interaction/machines/place.ts`).
  placementGhost: TransientPlacementGhost | null;
  pendingPlacement: PendingPlacementTemplate | null;

  // Measure tool (P2, `interaction/machines/measure.ts` via `scene/InteractionController.tsx`).
  measureCursor: TransientCursorHit | null;
  measureGhostA: Vec3 | null;
  measureRubberBandEnd: Vec3 | null;

  // Calibrate tool (P2, `interaction/machines/calibrate.ts`).
  calibrateCursor: TransientCursorHit | null;
  calibratePoints: Vec3[];
  calibrateRubberBandEnd: Vec3 | null;

  // Level tool (P2, `interaction/machines/level.ts`).
  levelCursor: TransientCursorHit | null;
  levelPoints: Vec3[];
}

export const transientStore = createStore<TransientState>(() => ({
  isDragging: false,
  dragPose: null,

  placementGhost: null,
  pendingPlacement: null,

  measureCursor: null,
  measureGhostA: null,
  measureRubberBandEnd: null,

  calibrateCursor: null,
  calibratePoints: [],
  calibrateRubberBandEnd: null,

  levelCursor: null,
  levelPoints: [],
}));

/** Resets every tool's transient visual state - used when the active tool changes or a gesture
 * is cancelled, so leftover ghosts/points/drag previews from the previous tool never linger. */
export function resetToolTransients(): void {
  transientStore.setState({
    isDragging: false,
    dragPose: null,
    placementGhost: null,
    measureCursor: null,
    measureGhostA: null,
    measureRubberBandEnd: null,
    calibrateCursor: null,
    calibratePoints: [],
    calibrateRubberBandEnd: null,
    levelCursor: null,
    levelPoints: [],
  });
}
