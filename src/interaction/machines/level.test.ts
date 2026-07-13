import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { RaycastFn } from '../raycast';
import { createLevelMachine, initialLevelState } from './level';

describe('level machine', () => {
  it('computes a plausible plane normal from 3 points on a tilted floor', () => {
    // A floor tilted `theta` about the X axis. Derive the 3 points and the expected normal
    // independently from the rotation formula (not from the same cross-product the machine
    // uses) so this is a genuine cross-check, not a tautology.
    const theta = (10 * Math.PI) / 180;
    const p0 = new Vector3(0, 0, 0);
    const p1 = new Vector3(1, 0, 0);
    const p2 = new Vector3(0, -Math.sin(theta), Math.cos(theta));
    const expectedNormal = new Vector3(0, Math.cos(theta), Math.sin(theta));

    const points = [p0, p1, p2];
    let hitIndex = 0;
    const scriptedRaycast: RaycastFn = () => {
      const point = points[hitIndex];
      hitIndex++;
      return point ? { point: point.clone(), normal: new Vector3(0, 1, 0) } : null;
    };

    const reduce = createLevelMachine(scriptedRaycast);
    let state = initialLevelState;
    let lastEffects: ReturnType<typeof reduce>['effects'] = [];
    for (let i = 0; i < 3; i++) {
      const result = reduce(state, {
        type: 'click',
        origin: new Vector3(0, 5, 0),
        direction: new Vector3(0, -1, 0),
      });
      state = result.state;
      lastEffects = result.effects;
    }

    expect(state).toEqual({ phase: 'idle' });
    const applied = lastEffects.find((e) => e.type === 'apply-level');
    expect(applied).toBeDefined();
    if (applied?.type === 'apply-level') {
      expect(applied.normal.x).toBeCloseTo(expectedNormal.x, 6);
      expect(applied.normal.y).toBeCloseTo(expectedNormal.y, 6);
      expect(applied.normal.z).toBeCloseTo(expectedNormal.z, 6);
      expect(applied.points).toEqual([p0, p1, p2]);
    }
  });

  it('accumulates points across clicks before completing on the third', () => {
    const points = [new Vector3(0, 0, 0), new Vector3(1, 0, 0)];
    let hitIndex = 0;
    const raycast: RaycastFn = () => {
      const point = points[hitIndex];
      hitIndex++;
      return point ? { point: point.clone(), normal: new Vector3(0, 1, 0) } : null;
    };
    const reduce = createLevelMachine(raycast);

    const first = reduce(initialLevelState, {
      type: 'click',
      origin: new Vector3(0, 0, 0),
      direction: new Vector3(0, -1, 0),
    });
    expect(first.state).toEqual({ phase: 'picking', points: [points[0]] });
    expect(first.effects).toContainEqual({ type: 'points', points: [points[0]] });

    const second = reduce(first.state, {
      type: 'click',
      origin: new Vector3(0, 0, 0),
      direction: new Vector3(0, -1, 0),
    });
    expect(second.state).toEqual({ phase: 'picking', points: [points[0], points[1]] });
  });

  it('Esc mid-pick cancels and clears collected points with no apply-level effect', () => {
    const raycast: RaycastFn = (origin) => ({
      point: origin.clone(),
      normal: new Vector3(0, 1, 0),
    });
    const reduce = createLevelMachine(raycast);
    const first = reduce(initialLevelState, {
      type: 'click',
      origin: new Vector3(1, 0, 0),
      direction: new Vector3(0, -1, 0),
    });
    expect(first.state).toEqual({ phase: 'picking', points: [new Vector3(1, 0, 0)] });

    const cancelled = reduce(first.state, { type: 'cancel' });
    expect(cancelled.state).toEqual({ phase: 'idle' });
    expect(cancelled.effects).toContainEqual({ type: 'cancelled' });
    expect(cancelled.effects).toContainEqual({ type: 'points', points: [] });
    expect(cancelled.effects.some((e) => e.type === 'apply-level')).toBe(false);
  });

  it('Esc while idle is a no-op', () => {
    const raycast: RaycastFn = () => null;
    const reduce = createLevelMachine(raycast);
    const result = reduce(initialLevelState, { type: 'cancel' });
    expect(result.state).toEqual({ phase: 'idle' });
    expect(result.effects).toEqual([]);
  });
});
