// Placement tool state machine: the ghost follows the cursor, raycast against the scan decides
// floor vs. wall mount, click drops the object, Shift+click keeps the tool armed for repeated
// placement, Esc cancels with no history entry (nothing was ever committed - the `place` effect
// only fires on an actual click, so cancelling mid-hover is automatic: there's simply no ghost to
// clear beyond the transient preview).
//
// Pure, React/DOM-free (see CLAUDE.md's purity boundary invariant): the scan raycast is injected
// via `RaycastFn`, same pattern as measure.ts/calibrate.ts/level.ts. `boundingSize` (what
// `parametric/registry.ts`'s `ParametricDef.boundingSize()` would return, or an asset's cached
// `dims`) is injected per-event as `template.boundingSize` rather than looked up here, because
// `interaction/` may not import `parametric/registry.ts` (app-local) - `scene/
// InteractionController.tsx` resolves the registry lookup and passes the result in.
//
// This module emits *intents only*. The `place` effect carries the fully-resolved pose (position/
// yaw/mount) this pure layer computed - it does NOT carry a complete `PlacedObject` (id, typeId/
// params or assetRef/dims, name), because assembling that requires `core/ids.ts`'s id generator
// and the catalog selection, both app-local/impure concerns. `InteractionController.tsx` combines
// this effect's pose with its own knowledge of what's being placed to build the full object and
// call `addObject()`.

import type { Vector3 } from 'three';
import { clamp, type Dims, yawFromForwardXZ } from '../mathUtils';
import type { RaycastFn } from '../raycast';
import {
  resolveSnap,
  type SnapCandidateMemory,
  type SnapContext,
  type SnapKind,
} from '../snapping';

export type Mount = 'floor' | 'wall';

/** What's currently armed to be placed - resolved by the adapter from the catalog selection
 * (parametric def + params, or a library/uploaded asset), never known to this pure module beyond
 * the one number it actually needs: the footprint/height it must fit and snap against. */
export interface PlaceTemplate {
  readonly boundingSize: Dims;
}

export interface GhostPose {
  readonly position: Vector3;
  readonly yaw: number;
  readonly mount: Mount;
  /** v1 validity heuristic, deliberately simple per the plan's "don't over-engineer collision
   * detection for v1" - see the module-level scope note below `classifySurface`. */
  readonly valid: boolean;
  readonly snappedTo: SnapKind | null;
}

export interface PlaceState {
  readonly ghost: GhostPose | null;
  readonly snapMemory: SnapCandidateMemory | null;
}

export const initialPlaceState: PlaceState = { ghost: null, snapMemory: null };

export type PlaceEvent =
  | {
      type: 'pointer-move';
      origin: Vector3;
      direction: Vector3;
      template: PlaceTemplate;
      snapContext: SnapContext;
    }
  | {
      type: 'click';
      origin: Vector3;
      direction: Vector3;
      template: PlaceTemplate;
      snapContext: SnapContext;
      /** Shift+click keeps the tool armed for repeated placement. */
      shift: boolean;
    }
  | { type: 'cancel' };

export type PlaceEffect =
  | { type: 'ghost'; ghost: GhostPose | null }
  | { type: 'place'; position: Vector3; yaw: number; mount: Mount }
  /** Emitted on a non-Shift click - the adapter should switch the active tool back to `select`.
   * Never emitted on Shift+click (plan: "Shift+click keeps placing"). */
  | { type: 'exit-place-tool' }
  | { type: 'cancelled' };

export interface PlaceReduceResult {
  state: PlaceState;
  effects: PlaceEffect[];
}

export type PlaceReducer = (state: PlaceState, event: PlaceEvent) => PlaceReduceResult;

// A wall-mounted ghost's height clamps to this range so it can never be dropped below the floor
// or absurdly high above a typical ceiling. This is a simple, documented v1 heuristic - it does
// not know the room's actual ceiling height (no ceiling detection exists yet).
const WALL_HEIGHT_MAX = 3.5;

/**
 * Floor (`normal.y > .85`) vs. wall (`|normal.y| < .4`) per the plan's two explicit thresholds.
 * Surfaces in between (steeply sloped, neither reliably floor nor wall - e.g. a ramp or an angled
 * scan artifact) are treated the same as a raycast miss: no ghost, no placement. This dead zone
 * and this behavior for it are a deliberate v1 scope simplification, not specified further by the
 * plan.
 */
function classifySurface(normal: Vector3): Mount | null {
  if (normal.y > 0.85) return 'floor';
  if (Math.abs(normal.y) < 0.4) return 'wall';
  return null;
}

interface RawPose {
  readonly position: Vector3;
  readonly yaw: number;
}

/**
 * The pre-snap pose for a given hit + mount. Floor items: sit exactly at the hit point, yaw = 0
 * (no auto-yaw - the user rotates after placement, per the plan). Wall items: yaw comes from the
 * (XZ-flattened) wall normal so the front face points into the room, height comes from the
 * cursor's world Y (clamped), and the footprint is pushed out from the wall along the normal by
 * half its depth so it sits flush instead of centered on (and clipping through) the wall surface.
 */
function computeRawPose(
  hit: { point: Vector3; normal: Vector3 },
  mount: Mount,
  dims: Dims,
): RawPose {
  if (mount === 'floor') {
    return { position: hit.point.clone(), yaw: 0 };
  }
  const flatNormal = hit.normal.clone().setY(0);
  if (flatNormal.lengthSq() < 1e-8) flatNormal.set(0, 0, 1); // degenerate near-vertical normal fallback
  flatNormal.normalize();
  const clampedY = clamp(hit.point.y, dims.height / 2, WALL_HEIGHT_MAX);
  const position = hit.point
    .clone()
    .setY(clampedY)
    .addScaledVector(flatNormal, dims.depth / 2);
  return { position, yaw: yawFromForwardXZ(flatNormal) };
}

/**
 * Builds the placement tool's reducer, closing over the injected scan raycast. Note: unlike
 * `raycastWalls` passed per-event inside `SnapContext` (used for the OUTward wall-snap search),
 * `raycastScan` here is the tool's own "what surface is the cursor over" raycast - both end up
 * calling the same BVH in practice, but they're conceptually distinct queries.
 */
export function createPlaceMachine(raycastScan: RaycastFn): PlaceReducer {
  function resolveGhost(
    state: PlaceState,
    origin: Vector3,
    direction: Vector3,
    template: PlaceTemplate,
    snapContext: SnapContext,
  ): { ghost: GhostPose | null; memory: SnapCandidateMemory | null } {
    const hit = raycastScan(origin, direction);
    if (!hit) return { ghost: null, memory: null };
    const mount = classifySurface(hit.normal);
    if (!mount) return { ghost: null, memory: null };

    const raw = computeRawPose(hit, mount, template.boundingSize);
    const snap = resolveSnap(
      { rawPosition: raw.position, rawYaw: raw.yaw, boundingSize: template.boundingSize },
      snapContext,
      state.snapMemory,
    );
    const ghost: GhostPose = {
      position: snap.position,
      yaw: snap.yaw,
      mount,
      valid: true, // hit !== null - see the module doc's validity-heuristic note
      snappedTo: snap.snappedTo,
    };
    return { ghost, memory: snap.memory };
  }

  return function reduce(state, event) {
    switch (event.type) {
      case 'pointer-move': {
        const { ghost, memory } = resolveGhost(
          state,
          event.origin,
          event.direction,
          event.template,
          event.snapContext,
        );
        return { state: { ghost, snapMemory: memory }, effects: [{ type: 'ghost', ghost }] };
      }

      case 'click': {
        const { ghost } = resolveGhost(
          state,
          event.origin,
          event.direction,
          event.template,
          event.snapContext,
        );
        if (!ghost)
          return {
            state: { ghost: null, snapMemory: null },
            effects: [{ type: 'ghost', ghost: null }],
          };

        const effects: PlaceEffect[] = [
          { type: 'place', position: ghost.position, yaw: ghost.yaw, mount: ghost.mount },
        ];
        if (!event.shift) effects.push({ type: 'exit-place-tool' });
        // Clear snap memory after a drop: the next hover (whether continuing to place, on
        // Shift+click, or a fresh placement later) should re-search from scratch rather than
        // sticking to where the just-placed object landed.
        return { state: { ghost: null, snapMemory: null }, effects };
      }

      case 'cancel': {
        if (!state.ghost && !state.snapMemory) return { state, effects: [] };
        return {
          state: { ghost: null, snapMemory: null },
          effects: [{ type: 'cancelled' }, { type: 'ghost', ghost: null }],
        };
      }

      default: {
        const exhaustive: never = event;
        return exhaustive;
      }
    }
  };
}
