// Measure tool state machine: click a raycast-snapped surface point to place point A, move for a
// rubber-band preview to the live cursor hit, click a second point to complete the measurement.
// Esc cancels an in-progress measurement with no history entry (CLAUDE.md's undo invariant).
//
// Pure, React/DOM-free (see CLAUDE.md's purity boundary invariant): raycasting is injected via
// `RaycastFn` so this is unit-testable with a fake raycaster over a synthetic plane instead of a
// real BVH. This module emits *intents only* - `create-measurement` describes a Measurement to
// create, it never touches the store; `scene/InteractionController.tsx` is the only place that
// dispatches the actual command.

import type { Vector3 } from 'three';
import type { RaycastFn, RaycastHit } from '../raycast';

export type MeasureState = { phase: 'idle' } | { phase: 'awaiting-second-point'; a: Vector3 };

export const initialMeasureState: MeasureState = { phase: 'idle' };

export type MeasureEvent =
  | { type: 'pointer-move'; origin: Vector3; direction: Vector3 }
  | { type: 'click'; origin: Vector3; direction: Vector3 }
  | { type: 'cancel' };

export type MeasureEffect =
  | { type: 'cursor'; hit: RaycastHit | null }
  | { type: 'ghost-a'; point: Vector3 | null }
  | { type: 'rubber-band'; point: Vector3 | null }
  | { type: 'create-measurement'; a: Vector3; b: Vector3 }
  | { type: 'cancelled' };

export interface MeasureReduceResult {
  state: MeasureState;
  effects: MeasureEffect[];
}

export type MeasureReducer = (state: MeasureState, event: MeasureEvent) => MeasureReduceResult;

/**
 * Builds the measure tool's reducer, closing over the injected raycast function. The returned
 * function is the pure `(state, event) -> {state, effects}` reducer the adapter drives.
 */
export function createMeasureMachine(raycast: RaycastFn): MeasureReducer {
  return function reduce(state, event) {
    switch (event.type) {
      case 'pointer-move': {
        const hit = raycast(event.origin, event.direction);
        const effects: MeasureEffect[] = [{ type: 'cursor', hit }];
        if (state.phase === 'awaiting-second-point') {
          effects.push({ type: 'rubber-band', point: hit ? hit.point : null });
        }
        return { state, effects };
      }

      case 'click': {
        const hit = raycast(event.origin, event.direction);
        if (!hit) return { state, effects: [{ type: 'cursor', hit: null }] };

        if (state.phase === 'idle') {
          return {
            state: { phase: 'awaiting-second-point', a: hit.point },
            effects: [
              { type: 'cursor', hit },
              { type: 'ghost-a', point: hit.point },
            ],
          };
        }

        // phase === 'awaiting-second-point': this click completes the measurement.
        return {
          state: { phase: 'idle' },
          effects: [
            { type: 'cursor', hit },
            { type: 'create-measurement', a: state.a, b: hit.point },
            { type: 'ghost-a', point: null },
            { type: 'rubber-band', point: null },
          ],
        };
      }

      case 'cancel': {
        if (state.phase === 'idle') return { state, effects: [] };
        return {
          state: { phase: 'idle' },
          effects: [
            { type: 'cancelled' },
            { type: 'ghost-a', point: null },
            { type: 'rubber-band', point: null },
          ],
        };
      }

      default: {
        const exhaustive: never = event;
        return exhaustive;
      }
    }
  };
}
