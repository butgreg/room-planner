// Select/move/rotate tool state machine - the default `select` tool. Three gestures share one
// machine because they share one pointerdown->pointermove->pointerup lifecycle and the same
// click-vs-drag threshold:
//   - click (no drag) on a placed object selects it; click on empty space deselects it (step 1 of
//     the Esc cascade: gesture -> selection -> drawer, per `gestures.ts`'s `nextEscTarget`).
//   - click-drag on the hit object moves it against a virtual y=0 plane (never the scan mesh -
//     prevents jumping onto scan clutter).
//   - a hit on the object's rotate-ring handle drags its yaw instead of its position; 15 degree
//     snap by default, 1 degree with Shift, free with Alt; `[`/`]` key nudges (no drag needed) go
//     through the separate `rotate-nudge` event, straight to a single `commit-rotate` effect.
//
// Rotate-ring hit-test contract (matches `mathUtils.ts`'s rotate-ring geometry contract exactly):
// the ring is a torus parented under the object's own group, local XZ plane, local
// `y = ROTATE_RING_Y`, major radius `rotateRingRadius(dims)`. Because it's parented under the
// object, a real raycast against it already reports world-space hit data with no special-case
// math on either side - this machine only needs to know WHICH part (`body` vs `rotate-ring`) the
// adapter's `raycastObjects` found, via `ObjectRaycastHit.part`.
//
// Pure, React/DOM-free (see CLAUDE.md's purity boundary invariant): the y=0 plane intersection is
// plain three.js math (`mathUtils.ts`), never an injected `RaycastFn` - nothing to fake, a math
// plane needs no BVH/scene stand-in. Wall/object/grid position snapping is delegated to
// `snapping.ts`'s `resolveSnap`, fed via the injected `SnapContext` the adapter builds fresh per
// pointermove. This module emits *intents only* - `commit-move`/`commit-rotate` describe the
// before/after pose to persist, never touching the store; `scene/InteractionController.tsx` is
// the only place that dispatches `updateObjectTransform`.

import { Vector3 } from 'three';
import { CLICK_DRAG_THRESHOLD_PX, type PointerPoint } from '../gestures';
import {
  type Dims,
  intersectGroundPlane,
  intersectHorizontalPlane,
  normalizeAngle,
} from '../mathUtils';
import type { ObjectRaycastHit } from '../raycast';
import {
  ROTATION_SNAP_DEFAULT,
  ROTATION_SNAP_FINE,
  type RotationSnapMode,
  resolveSnap,
  rotationSnapModeFromModifiers,
  type SnapCandidateMemory,
  type SnapContext,
  type SnapKind,
  snapYaw,
} from '../snapping';

export interface Pose {
  readonly position: Vector3;
  readonly yaw: number;
}

interface GrabCommon {
  readonly phase: 'grab';
  readonly objectId: string;
  readonly pointerDownScreen: PointerPoint;
  readonly dragConfirmed: boolean;
  readonly before: Pose;
  readonly current: Pose;
}

export type SelectMoveState =
  | { readonly phase: 'idle' }
  | (GrabCommon & {
      readonly mode: 'move';
      readonly boundingSize: Dims;
      readonly grabOffset: { readonly x: number; readonly z: number };
      readonly snapMemory: SnapCandidateMemory | null;
    })
  | (GrabCommon & {
      readonly mode: 'rotate';
      readonly pivot: Vector3;
      readonly startYaw: number;
      readonly startPointerAngle: number;
    });

export const initialSelectMoveState: SelectMoveState = { phase: 'idle' };

export type SelectMoveEvent =
  | {
      type: 'pointer-down';
      screen: PointerPoint;
      origin: Vector3;
      direction: Vector3;
      hit: ObjectRaycastHit;
      /** The hit object's live transform at gesture start (position + yaw radians) - resolved by
       * the adapter from the Object3D (source of truth during drags), never looked up here. */
      objectPose: Pose;
      boundingSize: Dims;
    }
  | {
      type: 'pointer-move';
      screen: PointerPoint;
      origin: Vector3;
      direction: Vector3;
      shift: boolean;
      snapContext: SnapContext;
    }
  | { type: 'pointer-up' }
  /** Pointerdown missed every object (gesture arbitration handed ownership to the camera - see
   * `gestures.ts`'s `arbitratePointerDown`) and the release stayed within the click threshold. */
  | { type: 'click-miss' }
  /** `[`/`]` key events: an immediate single-command rotation, no drag involved. */
  | {
      type: 'rotate-nudge';
      direction: 1 | -1;
      shift: boolean;
      objectId: string;
      position: Vector3;
      currentYaw: number;
    }
  | { type: 'cancel' };

export type SelectMoveEffect =
  | { type: 'select'; objectId: string | null }
  | { type: 'transient-move'; position: Vector3; snappedTo: SnapKind | null }
  | { type: 'transient-rotate'; yaw: number }
  | { type: 'commit-move'; objectId: string; before: Pose; after: Pose }
  | { type: 'commit-rotate'; objectId: string; before: Pose; after: Pose }
  /** Adapter resets the Object3D to its pre-drag transform - no store mutation, no history
   * entry (CLAUDE.md's undo invariant: "Esc mid-drag reverts with no history entry"). */
  | { type: 'revert' }
  | { type: 'cancelled' };

export interface SelectMoveReduceResult {
  state: SelectMoveState;
  effects: SelectMoveEffect[];
}

export type SelectMoveReducer = (
  state: SelectMoveState,
  event: SelectMoveEvent,
) => SelectMoveReduceResult;

function pastDragThreshold(down: PointerPoint, current: PointerPoint): boolean {
  const dx = current.x - down.x;
  const dy = current.y - down.y;
  return dx * dx + dy * dy > CLICK_DRAG_THRESHOLD_PX * CLICK_DRAG_THRESHOLD_PX;
}

/**
 * The select/move/rotate tool's reducer. Unlike `measure.ts`/`calibrate.ts`/`place.ts`, this
 * machine takes no injected raycast - `pointer-down` already carries the resolved
 * `ObjectRaycastHit` (arbitration happened in `gestures.ts`/the adapter before this is ever
 * called), and moves/rotates only ever consult plain math planes, never the scan or object
 * raycasters again mid-gesture.
 */
export function createSelectMoveMachine(): SelectMoveReducer {
  return function reduce(state, event) {
    switch (event.type) {
      case 'pointer-down': {
        if (event.hit.part === 'rotate-ring') {
          const pivot = event.objectPose.position.clone();
          const groundAtRing =
            intersectHorizontalPlane(event.origin, event.direction, pivot.y) ?? pivot.clone();
          const startPointerAngle = Math.atan2(groundAtRing.x - pivot.x, groundAtRing.z - pivot.z);
          return {
            state: {
              phase: 'grab',
              mode: 'rotate',
              objectId: event.hit.objectId,
              pointerDownScreen: event.screen,
              dragConfirmed: false,
              before: { position: event.objectPose.position.clone(), yaw: event.objectPose.yaw },
              current: { position: event.objectPose.position.clone(), yaw: event.objectPose.yaw },
              pivot,
              startYaw: event.objectPose.yaw,
              startPointerAngle,
            },
            effects: [],
          };
        }

        // Body hit -> move gesture. Selecting happens immediately (not deferred to pointerup) so
        // both a plain click and a drag end up with the hit object selected.
        const groundAtDown = intersectGroundPlane(event.origin, event.direction);
        const grabOffset = groundAtDown
          ? {
              x: groundAtDown.x - event.objectPose.position.x,
              z: groundAtDown.z - event.objectPose.position.z,
            }
          : { x: 0, z: 0 };
        return {
          state: {
            phase: 'grab',
            mode: 'move',
            objectId: event.hit.objectId,
            pointerDownScreen: event.screen,
            dragConfirmed: false,
            before: { position: event.objectPose.position.clone(), yaw: event.objectPose.yaw },
            current: { position: event.objectPose.position.clone(), yaw: event.objectPose.yaw },
            boundingSize: event.boundingSize,
            grabOffset,
            snapMemory: null,
          },
          effects: [{ type: 'select', objectId: event.hit.objectId }],
        };
      }

      case 'pointer-move': {
        if (state.phase !== 'grab') return { state, effects: [] };
        const dragConfirmed =
          state.dragConfirmed || pastDragThreshold(state.pointerDownScreen, event.screen);

        if (state.mode === 'move') {
          if (!dragConfirmed) return { state: { ...state, dragConfirmed }, effects: [] };
          const ground = intersectGroundPlane(event.origin, event.direction);
          if (!ground) return { state: { ...state, dragConfirmed }, effects: [] };
          const rawPosition = new Vector3(
            ground.x - state.grabOffset.x,
            state.before.position.y,
            ground.z - state.grabOffset.z,
          );
          const snap = resolveSnap(
            { rawPosition, rawYaw: state.before.yaw, boundingSize: state.boundingSize },
            event.snapContext,
            state.snapMemory,
          );
          return {
            state: {
              ...state,
              dragConfirmed,
              current: { position: snap.position, yaw: state.before.yaw },
              snapMemory: snap.memory,
            },
            effects: [
              { type: 'transient-move', position: snap.position, snappedTo: snap.snappedTo },
            ],
          };
        }

        // mode === 'rotate'
        if (!dragConfirmed) return { state: { ...state, dragConfirmed }, effects: [] };
        const ground = intersectHorizontalPlane(event.origin, event.direction, state.pivot.y);
        if (!ground) return { state: { ...state, dragConfirmed }, effects: [] };
        const pointerAngle = Math.atan2(ground.x - state.pivot.x, ground.z - state.pivot.z);
        const rawYaw = normalizeAngle(state.startYaw + (pointerAngle - state.startPointerAngle));
        const mode: RotationSnapMode = rotationSnapModeFromModifiers(
          event.shift,
          event.snapContext.altSuspend,
        );
        const yaw = snapYaw(rawYaw, mode);
        return {
          state: { ...state, dragConfirmed, current: { position: state.pivot, yaw } },
          effects: [{ type: 'transient-rotate', yaw }],
        };
      }

      case 'pointer-up': {
        if (state.phase !== 'grab') return { state, effects: [] };
        if (!state.dragConfirmed) return { state: { phase: 'idle' }, effects: [] };
        const effects: SelectMoveEffect[] =
          state.mode === 'move'
            ? [
                {
                  type: 'commit-move',
                  objectId: state.objectId,
                  before: state.before,
                  after: state.current,
                },
              ]
            : [
                {
                  type: 'commit-rotate',
                  objectId: state.objectId,
                  before: state.before,
                  after: state.current,
                },
              ];
        return { state: { phase: 'idle' }, effects };
      }

      case 'click-miss': {
        if (state.phase !== 'idle') return { state, effects: [] };
        return { state, effects: [{ type: 'select', objectId: null }] };
      }

      case 'rotate-nudge': {
        // Alt ("free rotation") has no meaning without a drag to be free along - only Shift
        // (fine, 1 degree) is honored for nudges; the default increment is 15 degrees.
        const step = event.shift ? ROTATION_SNAP_FINE : ROTATION_SNAP_DEFAULT;
        const after = normalizeAngle(event.currentYaw + event.direction * step);
        return {
          state,
          effects: [
            {
              type: 'commit-rotate',
              objectId: event.objectId,
              before: { position: event.position, yaw: event.currentYaw },
              after: { position: event.position, yaw: after },
            },
          ],
        };
      }

      case 'cancel': {
        if (state.phase !== 'grab') return { state, effects: [] };
        return { state: { phase: 'idle' }, effects: [{ type: 'revert' }, { type: 'cancelled' }] };
      }

      default: {
        const exhaustive: never = event;
        return exhaustive;
      }
    }
  };
}
