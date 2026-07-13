import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Dims } from '../mathUtils';
import type { RaycastFn } from '../raycast';
import type { SnapContext } from '../snapping';
import { createPlaceMachine, initialPlaceState, type PlaceState } from './place';

const dims: Dims = { width: 0.6, depth: 0.4, height: 1.0 };
const noSnap: SnapContext = {
  raycastWalls: () => null,
  neighbors: [],
  gridSize: null,
  altSuspend: false,
};

const floorRaycast: RaycastFn = (origin) => ({
  point: new Vector3(origin.x, 0, origin.z),
  normal: new Vector3(0, 1, 0),
});

const wallRaycast: RaycastFn = () => ({
  point: new Vector3(5, 1.2, 3),
  normal: new Vector3(1, 0, 0),
});

/** Neither the floor (`normal.y > .85`) nor the wall (`|normal.y| < .4`) threshold - the
 * documented dead-zone that place.ts treats as "no valid surface", same as a raycast miss. */
const deadZoneRaycast: RaycastFn = () => ({
  point: new Vector3(0, 1, 0),
  normal: new Vector3(0, 0.6, 0.8),
});

const missRaycast: RaycastFn = () => null;

const down = new Vector3(0, -1, 0);

function moveEvent(origin: Vector3) {
  return {
    type: 'click' as const,
    origin,
    direction: down,
    template: { boundingSize: dims },
    snapContext: noSnap,
    shift: false,
  };
}

describe('place machine - validity by surface normal', () => {
  it('floor hit (normal.y > .85): ghost sits at the hit point with yaw 0, valid', () => {
    const reduce = createPlaceMachine(floorRaycast);
    const result = reduce(initialPlaceState, {
      type: 'pointer-move',
      origin: new Vector3(2, 5, 3),
      direction: down,
      template: { boundingSize: dims },
      snapContext: noSnap,
    });
    const ghostEffect = result.effects.find((e) => e.type === 'ghost');
    expect(ghostEffect?.type).toBe('ghost');
    if (ghostEffect?.type === 'ghost') {
      expect(ghostEffect.ghost).not.toBeNull();
      expect(ghostEffect.ghost?.mount).toBe('floor');
      expect(ghostEffect.ghost?.yaw).toBe(0);
      expect(ghostEffect.ghost?.valid).toBe(true);
      expect(ghostEffect.ghost?.position).toEqual(new Vector3(2, 0, 3));
    }
  });

  it('wall hit (|normal.y| < .4): yaw comes from the wall normal, height from the cursor, pushed flush off the wall', () => {
    const reduce = createPlaceMachine(wallRaycast);
    const result = reduce(initialPlaceState, {
      type: 'pointer-move',
      origin: new Vector3(0, 0, 0),
      direction: down,
      template: { boundingSize: dims },
      snapContext: noSnap,
    });
    const ghostEffect = result.effects.find((e) => e.type === 'ghost');
    if (ghostEffect?.type !== 'ghost') throw new Error('expected a ghost effect');
    expect(ghostEffect.ghost).not.toBeNull();
    expect(ghostEffect.ghost?.mount).toBe('wall');
    // yawFromForwardXZ((1,0,0)) = atan2(1, 0) = pi/2
    expect(ghostEffect.ghost?.yaw).toBeCloseTo(Math.PI / 2, 6);
    // pushed out from the wall (x=5) by half the depth (0.2), toward -X (into the room)... the
    // wall normal here is +X, so the footprint is pushed along +X, away from the wall surface.
    expect(ghostEffect.ghost?.position.x).toBeCloseTo(5 + dims.depth / 2, 6);
    expect(ghostEffect.ghost?.position.y).toBeCloseTo(1.2, 6); // cursor height, within clamp range
    expect(ghostEffect.ghost?.valid).toBe(true);
  });

  it('a normal in the dead zone between floor and wall thresholds clears the ghost', () => {
    const reduce = createPlaceMachine(deadZoneRaycast);
    const result = reduce(initialPlaceState, {
      type: 'pointer-move',
      origin: new Vector3(0, 5, 0),
      direction: down,
      template: { boundingSize: dims },
      snapContext: noSnap,
    });
    const ghostEffect = result.effects.find((e) => e.type === 'ghost');
    expect(ghostEffect).toEqual({ type: 'ghost', ghost: null });
  });

  it('a raycast miss clears the ghost (floating in open air, per the simple v1 heuristic)', () => {
    const reduce = createPlaceMachine(missRaycast);
    const result = reduce(initialPlaceState, {
      type: 'pointer-move',
      origin: new Vector3(0, 5, 0),
      direction: down,
      template: { boundingSize: dims },
      snapContext: noSnap,
    });
    const ghostEffect = result.effects.find((e) => e.type === 'ghost');
    expect(ghostEffect).toEqual({ type: 'ghost', ghost: null });
  });
});

describe('place machine - drop behavior', () => {
  it('click drops exactly one `place` effect and exits the tool (no Shift)', () => {
    const reduce = createPlaceMachine(floorRaycast);
    const result = reduce(initialPlaceState, moveEvent(new Vector3(1, 5, 1)));
    const placeEffects = result.effects.filter((e) => e.type === 'place');
    expect(placeEffects).toHaveLength(1);
    expect(result.effects.some((e) => e.type === 'exit-place-tool')).toBe(true);
    expect(result.state.ghost).toBeNull();
  });

  it('Shift+click drops without exiting the tool, ready for repeated placement', () => {
    const reduce = createPlaceMachine(floorRaycast);
    const result = reduce(initialPlaceState, { ...moveEvent(new Vector3(1, 5, 1)), shift: true });
    expect(result.effects.filter((e) => e.type === 'place')).toHaveLength(1);
    expect(result.effects.some((e) => e.type === 'exit-place-tool')).toBe(false);
  });

  it('clicking on an invalid surface (miss) does not place anything', () => {
    const reduce = createPlaceMachine(missRaycast);
    const result = reduce(initialPlaceState, moveEvent(new Vector3(1, 5, 1)));
    expect(result.effects.some((e) => e.type === 'place')).toBe(false);
  });
});

describe('place machine - Esc cancels with no commit', () => {
  it('Esc while hovering a valid ghost clears it and never emits `place`', () => {
    const reduce = createPlaceMachine(floorRaycast);
    const hovered = reduce(initialPlaceState, {
      type: 'pointer-move',
      origin: new Vector3(1, 5, 1),
      direction: down,
      template: { boundingSize: dims },
      snapContext: noSnap,
    });
    const cancelled = reduce(hovered.state, { type: 'cancel' });
    expect(cancelled.state).toEqual({ ghost: null, snapMemory: null } satisfies PlaceState);
    expect(cancelled.effects).toContainEqual({ type: 'cancelled' });
    expect(cancelled.effects).toContainEqual({ type: 'ghost', ghost: null });
    expect(cancelled.effects.some((e) => e.type === 'place')).toBe(false);
  });

  it('Esc while idle is a no-op', () => {
    const reduce = createPlaceMachine(floorRaycast);
    const result = reduce(initialPlaceState, { type: 'cancel' });
    expect(result.effects).toEqual([]);
  });
});
