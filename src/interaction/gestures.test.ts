import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { arbitratePointerDown, CLICK_DRAG_THRESHOLD_PX, isClick, nextEscTarget } from './gestures';
import type { ObjectRaycastHit, RaycastObjectsFn } from './raycast';

describe('isClick', () => {
  it('treats movement at or under the threshold as a click', () => {
    expect(isClick({ x: 10, y: 10 }, { x: 10, y: 10 })).toBe(true);
    expect(isClick({ x: 10, y: 10 }, { x: 10 + CLICK_DRAG_THRESHOLD_PX, y: 10 })).toBe(true);
    expect(isClick({ x: 10, y: 10 }, { x: 13, y: 10 })).toBe(true);
  });

  it('treats movement past the threshold as a drag', () => {
    expect(isClick({ x: 10, y: 10 }, { x: 10 + CLICK_DRAG_THRESHOLD_PX + 1, y: 10 })).toBe(false);
    expect(isClick({ x: 0, y: 0 }, { x: 3, y: 3 })).toBe(false); // diagonal distance ~4.24 > 4
  });
});

describe('nextEscTarget', () => {
  it('cascades gesture -> selection -> drawer -> null', () => {
    expect(nextEscTarget({ hasActiveGesture: true, hasSelection: true, isDrawerOpen: true })).toBe(
      'gesture',
    );
    expect(nextEscTarget({ hasActiveGesture: false, hasSelection: true, isDrawerOpen: true })).toBe(
      'selection',
    );
    expect(
      nextEscTarget({ hasActiveGesture: false, hasSelection: false, isDrawerOpen: true }),
    ).toBe('drawer');
    expect(
      nextEscTarget({ hasActiveGesture: false, hasSelection: false, isDrawerOpen: false }),
    ).toBeNull();
  });
});

describe('arbitratePointerDown', () => {
  const hit: ObjectRaycastHit = {
    objectId: 'obj-1',
    part: 'body',
    point: new Vector3(1, 0, 1),
    normal: new Vector3(0, 1, 0),
  };
  const origin = new Vector3(0, 5, 0);
  const direction = new Vector3(0, -1, 0);

  it('a hit placed object owns the gesture', () => {
    const raycastObjects: RaycastObjectsFn = () => hit;
    const result = arbitratePointerDown(origin, direction, raycastObjects);
    expect(result).toEqual({ owner: 'object', hit });
  });

  it('a miss hands the gesture to the camera', () => {
    const raycastObjects: RaycastObjectsFn = () => null;
    const result = arbitratePointerDown(origin, direction, raycastObjects);
    expect(result).toEqual({ owner: 'camera', hit: null });
  });
});
