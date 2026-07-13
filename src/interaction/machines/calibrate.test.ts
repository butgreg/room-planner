import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { RaycastFn } from '../raycast';
import { createCalibrateMachine, initialCalibrateState } from './calibrate';

const planeRaycast: RaycastFn = (origin, direction) => {
  if (direction.y >= 0) return null;
  const t = -origin.y / direction.y;
  if (t < 0) return null;
  return { point: origin.clone().addScaledVector(direction, t), normal: new Vector3(0, 1, 0) };
};

const down = new Vector3(0, -1, 0);

describe('calibrate machine', () => {
  it('computes the scale factor from two picked points and a typed known distance', () => {
    const reduce = createCalibrateMachine(planeRaycast);

    const clickA = reduce(initialCalibrateState, {
      type: 'click',
      origin: new Vector3(0, 2, 0),
      direction: down,
    });
    const clickB = reduce(clickA.state, {
      type: 'click',
      origin: new Vector3(2, 2, 0), // raw distance: 2m between the two picked points
      direction: down,
    });
    expect(clickB.state).toEqual({
      phase: 'awaiting-distance',
      a: new Vector3(0, 0, 0),
      b: new Vector3(2, 0, 0),
      rawDistance: 2,
    });
    expect(clickB.effects).toContainEqual({ type: 'request-distance-input', rawDistance: 2 });

    const entered = reduce(clickB.state, { type: 'distance-entered', meters: 3 });
    expect(entered.state).toEqual({ phase: 'idle' });
    const applied = entered.effects.find((e) => e.type === 'apply-calibration');
    expect(applied).toBeDefined();
    if (applied?.type === 'apply-calibration') {
      expect(applied.rawDistance).toBeCloseTo(2, 6);
      expect(applied.knownDistance).toBe(3);
      expect(applied.scaleFactor).toBeCloseTo(1.5, 6); // typed 3m over a measured 2m baseline
    }
  });

  it('ignores clicks while a typed distance is pending', () => {
    const reduce = createCalibrateMachine(planeRaycast);
    const clickA = reduce(initialCalibrateState, {
      type: 'click',
      origin: new Vector3(0, 2, 0),
      direction: down,
    });
    const clickB = reduce(clickA.state, {
      type: 'click',
      origin: new Vector3(2, 2, 0),
      direction: down,
    });
    const stray = reduce(clickB.state, {
      type: 'click',
      origin: new Vector3(5, 2, 0),
      direction: down,
    });
    expect(stray.state).toBe(clickB.state);
    expect(stray.effects).toEqual([]);
  });

  it('Esc mid-calibration cancels with no apply-calibration effect and resets to idle', () => {
    const reduce = createCalibrateMachine(planeRaycast);
    const clickA = reduce(initialCalibrateState, {
      type: 'click',
      origin: new Vector3(0, 2, 0),
      direction: down,
    });
    const cancelled = reduce(clickA.state, { type: 'cancel' });
    expect(cancelled.state).toEqual({ phase: 'idle' });
    expect(cancelled.effects.some((e) => e.type === 'apply-calibration')).toBe(false);
    expect(cancelled.effects).toContainEqual({ type: 'cancelled' });
  });

  it('rejects a non-positive typed distance without applying a calibration', () => {
    const reduce = createCalibrateMachine(planeRaycast);
    const clickA = reduce(initialCalibrateState, {
      type: 'click',
      origin: new Vector3(0, 2, 0),
      direction: down,
    });
    const clickB = reduce(clickA.state, {
      type: 'click',
      origin: new Vector3(2, 2, 0),
      direction: down,
    });
    const entered = reduce(clickB.state, { type: 'distance-entered', meters: 0 });
    expect(entered.state).toBe(clickB.state);
    expect(entered.effects).toEqual([{ type: 'invalid-points' }]);
  });
});
