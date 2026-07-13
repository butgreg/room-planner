// Pointer gesture arbitration primitives shared by every tool machine: the 4px click-vs-drag
// threshold, pointerdown ownership arbitration, and the Esc cascade (gesture -> selection ->
// drawer). Pure, React/DOM-free - see CLAUDE.md's purity boundary invariant.
//
// P3 note: the full pointerdown "raycast placed objects first; hit -> object owns the gesture;
// miss -> camera owns it" arbitration described in the plan is what `arbitratePointerDown` below
// implements - it's a P3-only concern because only the select/move tool has the ambiguity of
// "did this click want to grab a placed object, or orbit the camera?". P2's tools (measure/
// calibrate/level) don't have that ambiguity - while one of them is active, every completed click
// *is* the tool's business, full stop, so they never call this. `scene/InteractionController.tsx`
// owns wiring pointerdown/up/move and CameraControls enable/disable around these primitives.

import type { Vector3 } from 'three';
import type { ObjectRaycastHit, RaycastObjectsFn } from './raycast';

export const CLICK_DRAG_THRESHOLD_PX = 4;

export interface PointerPoint {
  readonly x: number;
  readonly y: number;
}

/** True when a pointerup landed within the click-vs-drag threshold of its pointerdown - i.e.
 * this gesture should be treated as a click (place/select a point), not a drag (orbit/pan). */
export function isClick(down: PointerPoint, up: PointerPoint): boolean {
  const dx = up.x - down.x;
  const dy = up.y - down.y;
  return dx * dx + dy * dy <= CLICK_DRAG_THRESHOLD_PX * CLICK_DRAG_THRESHOLD_PX;
}

export type GestureOwner = 'object' | 'camera';

export interface PointerDownArbitration {
  /** `'object'`: a placed object (or its rotate ring) was hit - the caller should capture the
   * pointer and disable CameraControls; the object owns the gesture. `'camera'`: nothing was
   * hit - CameraControls stays enabled and owns the gesture as normal (orbit/pan/dolly); the
   * caller should NOT capture the pointer, but should still track the down/up screen position
   * itself so a plain click (not a drag) on empty space can still deselect - see
   * `selectMove.ts`'s `click-miss` event. */
  readonly owner: GestureOwner;
  readonly hit: ObjectRaycastHit | null;
}

/**
 * Pointerdown arbitration for the select/move tool: raycast placed objects (and the selected
 * object's rotate-ring handle, when one is mounted) first via the injected `raycastObjects` -
 * same injection pattern as every machine's `RaycastFn` (see `raycast.ts`). A hit wins the
 * gesture for the object; a miss hands the gesture to the camera.
 */
export function arbitratePointerDown(
  origin: Vector3,
  direction: Vector3,
  raycastObjects: RaycastObjectsFn,
): PointerDownArbitration {
  const hit = raycastObjects(origin, direction);
  return hit ? { owner: 'object', hit } : { owner: 'camera', hit: null };
}

export type EscTarget = 'gesture' | 'selection' | 'drawer';

export interface EscCascadeInput {
  readonly hasActiveGesture: boolean;
  readonly hasSelection: boolean;
  readonly isDrawerOpen: boolean;
}

/**
 * What pressing Esc should target next, in cascade order: cancel an in-progress gesture first
 * (no history entry - see CLAUDE.md's undo invariant), then clear the current selection, then
 * close the catalog drawer. `null` means Esc has nothing to do.
 */
export function nextEscTarget(input: EscCascadeInput): EscTarget | null {
  if (input.hasActiveGesture) return 'gesture';
  if (input.hasSelection) return 'selection';
  if (input.isDrawerOpen) return 'drawer';
  return null;
}
