// Calibrate tool state machine: click 2 surface points, then await a typed known distance. This
// module never knows units exist (CLAUDE.md invariant #1 reserves that to `core/units.ts`) - the
// adapter/UI layer parses free-form text (`32in`, `7' 3"`, ...) into meters and feeds back a plain
// number via the `distance-entered` event. What this machine emits is the scale factor needed to
// rescale the scan root (the ratio of the typed distance to the raw distance between the two
// picked points) - the adapter applies that to `doc.scan.normalization.unitScale` and re-floors.
//
// Pure, React/DOM-free (see CLAUDE.md's purity boundary invariant): raycasting is injected via
// `RaycastFn`, same pattern as `measure.ts`.

import type { Vector3 } from 'three';
import type { RaycastFn, RaycastHit } from '../raycast';

export type CalibrateState =
  | { phase: 'idle' }
  | { phase: 'awaiting-second-point'; a: Vector3 }
  | { phase: 'awaiting-distance'; a: Vector3; b: Vector3; rawDistance: number };

export const initialCalibrateState: CalibrateState = { phase: 'idle' };

export type CalibrateEvent =
  | { type: 'pointer-move'; origin: Vector3; direction: Vector3 }
  | { type: 'click'; origin: Vector3; direction: Vector3 }
  /** `meters` is already-parsed - see the module comment. */
  | { type: 'distance-entered'; meters: number }
  | { type: 'cancel' };

export type CalibrateEffect =
  | { type: 'cursor'; hit: RaycastHit | null }
  | { type: 'point-a'; point: Vector3 | null }
  | { type: 'point-b'; point: Vector3 | null }
  | { type: 'rubber-band'; point: Vector3 | null }
  | { type: 'request-distance-input'; rawDistance: number }
  | {
      type: 'apply-calibration';
      a: Vector3;
      b: Vector3;
      rawDistance: number;
      knownDistance: number;
      /** `knownDistance / rawDistance` - multiply the scan's current `unitScale` by this. */
      scaleFactor: number;
    }
  | { type: 'invalid-points' }
  | { type: 'cancelled' };

export interface CalibrateReduceResult {
  state: CalibrateState;
  effects: CalibrateEffect[];
}

export type CalibrateReducer = (
  state: CalibrateState,
  event: CalibrateEvent,
) => CalibrateReduceResult;

// Points closer than this (in whatever space the injected raycast returns) are treated as
// coincident - typing a known distance against a near-zero baseline would blow the scale up
// toward infinity.
const MIN_BASELINE = 1e-5;

/**
 * Builds the calibrate tool's reducer, closing over the injected raycast function. The returned
 * function is the pure `(state, event) -> {state, effects}` reducer the adapter drives.
 */
export function createCalibrateMachine(raycast: RaycastFn): CalibrateReducer {
  return function reduce(state, event) {
    switch (event.type) {
      case 'pointer-move': {
        const hit = raycast(event.origin, event.direction);
        const effects: CalibrateEffect[] = [{ type: 'cursor', hit }];
        if (state.phase === 'awaiting-second-point') {
          effects.push({ type: 'rubber-band', point: hit ? hit.point : null });
        }
        return { state, effects };
      }

      case 'click': {
        if (state.phase === 'awaiting-distance') {
          // A typed distance is pending; further clicks are ignored until it resolves or Esc.
          return { state, effects: [] };
        }

        const hit = raycast(event.origin, event.direction);
        if (!hit) return { state, effects: [{ type: 'cursor', hit: null }] };

        if (state.phase === 'idle') {
          return {
            state: { phase: 'awaiting-second-point', a: hit.point },
            effects: [
              { type: 'cursor', hit },
              { type: 'point-a', point: hit.point },
            ],
          };
        }

        // phase === 'awaiting-second-point'
        const rawDistance = state.a.distanceTo(hit.point);
        if (rawDistance < MIN_BASELINE) {
          return { state, effects: [{ type: 'cursor', hit }, { type: 'invalid-points' }] };
        }
        return {
          state: { phase: 'awaiting-distance', a: state.a, b: hit.point, rawDistance },
          effects: [
            { type: 'cursor', hit },
            { type: 'point-b', point: hit.point },
            { type: 'rubber-band', point: null },
            { type: 'request-distance-input', rawDistance },
          ],
        };
      }

      case 'distance-entered': {
        if (state.phase !== 'awaiting-distance') return { state, effects: [] };
        if (!Number.isFinite(event.meters) || event.meters <= 0) {
          return { state, effects: [{ type: 'invalid-points' }] };
        }
        return {
          state: { phase: 'idle' },
          effects: [
            {
              type: 'apply-calibration',
              a: state.a,
              b: state.b,
              rawDistance: state.rawDistance,
              knownDistance: event.meters,
              scaleFactor: event.meters / state.rawDistance,
            },
            { type: 'point-a', point: null },
            { type: 'point-b', point: null },
          ],
        };
      }

      case 'cancel': {
        if (state.phase === 'idle') return { state, effects: [] };
        return {
          state: { phase: 'idle' },
          effects: [
            { type: 'cancelled' },
            { type: 'point-a', point: null },
            { type: 'point-b', point: null },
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
