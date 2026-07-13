import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { RaycastFn } from '../raycast';
import { createMeasureMachine, initialMeasureState, type MeasureState } from './measure';

// Fake raycaster over a synthetic flat plane at y = 0: any ray pointed downward hits the plane
// at (origin.x, 0, origin.z); an upward/parallel ray misses. This is exactly the "synthetic
// plane" fake the purity boundary is designed to make possible - no BVH, no scene objects.
const planeRaycast: RaycastFn = (origin, direction) => {
  if (direction.y >= 0) return null;
  const t = -origin.y / direction.y;
  if (t < 0) return null;
  return { point: origin.clone().addScaledVector(direction, t), normal: new Vector3(0, 1, 0) };
};

const down = new Vector3(0, -1, 0);

describe('measure machine', () => {
  it('places point A on the first click, rubber-bands on move, completes on the second click', () => {
    const reduce = createMeasureMachine(planeRaycast);
    let state: MeasureState = initialMeasureState;

    const clickA = reduce(state, { type: 'click', origin: new Vector3(1, 2, 0), direction: down });
    state = clickA.state;
    expect(state).toEqual({ phase: 'awaiting-second-point', a: new Vector3(1, 0, 0) });
    expect(clickA.effects).toContainEqual({ type: 'ghost-a', point: new Vector3(1, 0, 0) });

    const move = reduce(state, {
      type: 'pointer-move',
      origin: new Vector3(4, 2, 0),
      direction: down,
    });
    expect(move.state).toBe(state); // pointer-move never changes machine state
    expect(move.effects).toContainEqual({ type: 'rubber-band', point: new Vector3(4, 0, 0) });

    const clickB = reduce(state, { type: 'click', origin: new Vector3(4, 2, 0), direction: down });
    expect(clickB.state).toEqual({ phase: 'idle' });
    const created = clickB.effects.find((e) => e.type === 'create-measurement');
    expect(created).toBeDefined();
    if (created?.type === 'create-measurement') {
      expect(created.a).toEqual(new Vector3(1, 0, 0));
      expect(created.b).toEqual(new Vector3(4, 0, 0));
      expect(created.a.distanceTo(created.b)).toBeCloseTo(3, 6);
    }
  });

  it('Esc mid-measurement cancels with no measurement created and resets to idle', () => {
    const reduce = createMeasureMachine(planeRaycast);
    const clickA = reduce(initialMeasureState, {
      type: 'click',
      origin: new Vector3(0, 2, 0),
      direction: down,
    });
    expect(clickA.state.phase).toBe('awaiting-second-point');

    const cancelled = reduce(clickA.state, { type: 'cancel' });
    expect(cancelled.state).toEqual({ phase: 'idle' });
    expect(cancelled.effects.some((e) => e.type === 'create-measurement')).toBe(false);
    expect(cancelled.effects).toContainEqual({ type: 'cancelled' });
    expect(cancelled.effects).toContainEqual({ type: 'ghost-a', point: null });
  });

  it('Esc while idle is a no-op', () => {
    const reduce = createMeasureMachine(planeRaycast);
    const result = reduce(initialMeasureState, { type: 'cancel' });
    expect(result.state).toEqual({ phase: 'idle' });
    expect(result.effects).toEqual([]);
  });

  it('a raycast miss on click does not place a point', () => {
    const missRaycast: RaycastFn = () => null;
    const reduce = createMeasureMachine(missRaycast);
    const result = reduce(initialMeasureState, {
      type: 'click',
      origin: new Vector3(0, 0, 0),
      direction: new Vector3(0, 1, 0),
    });
    expect(result.state).toEqual({ phase: 'idle' });
    expect(result.effects).toEqual([{ type: 'cursor', hit: null }]);
  });
});
