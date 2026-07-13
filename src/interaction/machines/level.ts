// Level tool state machine: pick 3 floor points, compute a best-fit plane pure-functionally (via
// the cross product of two edge vectors), emit an effect describing that plane. The adapter
// derives a corrective quaternion + re-floor from it and applies both to
// `doc.scan.normalization` (`levelQuaternion` + `floorY`).
//
// Pure, React/DOM-free (see CLAUDE.md's purity boundary invariant): raycasting is injected via
// `RaycastFn`, same pattern as `measure.ts` / `calibrate.ts`.

import type { Vector3 } from 'three';
import type { RaycastFn, RaycastHit } from '../raycast';

export type LevelState = { phase: 'idle' } | { phase: 'picking'; points: Vector3[] };

export const initialLevelState: LevelState = { phase: 'idle' };

export type LevelEvent =
  | { type: 'pointer-move'; origin: Vector3; direction: Vector3 }
  | { type: 'click'; origin: Vector3; direction: Vector3 }
  | { type: 'cancel' };

export type LevelEffect =
  | { type: 'cursor'; hit: RaycastHit | null }
  | { type: 'points'; points: Vector3[] }
  | { type: 'apply-level'; normal: Vector3; points: [Vector3, Vector3, Vector3] }
  | { type: 'degenerate-points' }
  | { type: 'cancelled' };

export interface LevelReduceResult {
  state: LevelState;
  effects: LevelEffect[];
}

export type LevelReducer = (state: LevelState, event: LevelEvent) => LevelReduceResult;

// Cross-product magnitude below this (points nearly collinear) doesn't reliably define a plane.
const MIN_CROSS_LENGTH = 1e-9;

/** Best-fit plane normal from 3 non-collinear points, via the cross product of two edge vectors,
 * oriented to have a non-negative Y component (floor normals point "up"). Null if the points are
 * (near-)collinear and don't define a plane. */
function planeNormalFromPoints(p0: Vector3, p1: Vector3, p2: Vector3): Vector3 | null {
  const edgeA = p1.clone().sub(p0);
  const edgeB = p2.clone().sub(p0);
  const normal = edgeA.cross(edgeB);
  if (normal.length() < MIN_CROSS_LENGTH) return null;
  normal.normalize();
  if (normal.y < 0) normal.negate();
  return normal;
}

/**
 * Builds the level tool's reducer, closing over the injected raycast function. The returned
 * function is the pure `(state, event) -> {state, effects}` reducer the adapter drives.
 */
export function createLevelMachine(raycast: RaycastFn): LevelReducer {
  return function reduce(state, event) {
    switch (event.type) {
      case 'pointer-move': {
        const hit = raycast(event.origin, event.direction);
        return { state, effects: [{ type: 'cursor', hit }] };
      }

      case 'click': {
        const hit = raycast(event.origin, event.direction);
        if (!hit) return { state, effects: [{ type: 'cursor', hit: null }] };

        const priorPoints = state.phase === 'picking' ? state.points : [];
        const points = [...priorPoints, hit.point];

        if (points.length < 3) {
          return {
            state: { phase: 'picking', points },
            effects: [
              { type: 'cursor', hit },
              { type: 'points', points },
            ],
          };
        }

        const [p0, p1, p2] = points as [Vector3, Vector3, Vector3];
        const normal = planeNormalFromPoints(p0, p1, p2);
        if (!normal) {
          // Degenerate (collinear) third pick: drop just that point and keep waiting for a
          // better one instead of silently discarding the whole gesture.
          const retryPoints = [p0, p1];
          return {
            state: { phase: 'picking', points: retryPoints },
            effects: [
              { type: 'cursor', hit },
              { type: 'degenerate-points' },
              { type: 'points', points: retryPoints },
            ],
          };
        }

        return {
          state: { phase: 'idle' },
          effects: [
            { type: 'cursor', hit },
            { type: 'apply-level', normal, points: [p0, p1, p2] },
            { type: 'points', points: [] },
          ],
        };
      }

      case 'cancel': {
        if (state.phase === 'idle') return { state, effects: [] };
        return {
          state: { phase: 'idle' },
          effects: [{ type: 'cancelled' }, { type: 'points', points: [] }],
        };
      }

      default: {
        const exhaustive: never = event;
        return exhaustive;
      }
    }
  };
}
