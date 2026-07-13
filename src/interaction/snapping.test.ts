import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Dims } from './mathUtils';
import type { RaycastFn } from './raycast';
import {
  GRID_SNAP_CAPTURE_FRACTION,
  OBJECT_SNAP_DISTANCE,
  ROTATION_SNAP_DEFAULT,
  ROTATION_SNAP_FINE,
  resolveSnap,
  rotationSnapModeFromModifiers,
  type SnapCandidateMemory,
  type SnapContext,
  type SnapNeighbor,
  snapYaw,
  WALL_SNAP_DISTANCE,
} from './snapping';

const noWalls: RaycastFn = () => null;

/** A vertical wall at world x = 5, facing back into the room (-X normal) - only hit by rays
 * traveling in the +X direction, matching the +X outward face-ray `findWallSnapCandidate` casts. */
const wallAtX5: RaycastFn = (origin, direction) => {
  if (direction.x <= 0) return null;
  const t = (5 - origin.x) / direction.x;
  if (t < 0) return null;
  return { point: new Vector3(5, origin.y, origin.z), normal: new Vector3(-1, 0, 0) };
};

const unitDims: Dims = { width: 1, depth: 1, height: 1 };

function baseContext(overrides: Partial<SnapContext> = {}): SnapContext {
  return {
    raycastWalls: noWalls,
    neighbors: [],
    gridSize: null,
    altSuspend: false,
    ...overrides,
  };
}

describe('resolveSnap - wall snap', () => {
  it('snaps a footprint face flush against a nearby wall and yaw-aligns to its normal', () => {
    const context = baseContext({ raycastWalls: wallAtX5 });
    const result = resolveSnap(
      {
        rawPosition: new Vector3(4.85, 0, 0),
        rawYaw: 0,
        boundingSize: { width: 0.2, depth: 0.2, height: 1 },
      },
      context,
      null,
    );
    expect(result.snappedTo).toBe('wall');
    // The +X face (at rawPosition.x + 0.1) should land exactly on the wall (x=5).
    expect(result.position.x).toBeCloseTo(4.9, 6);
    expect(result.memory).not.toBeNull();
  });

  it('does not snap when the nearest wall is farther than the threshold', () => {
    const context = baseContext({ raycastWalls: wallAtX5 });
    const result = resolveSnap(
      { rawPosition: new Vector3(0, 0, 0), rawYaw: 0, boundingSize: unitDims },
      context,
      null,
    );
    expect(result.snappedTo).toBeNull();
    expect(result.position.x).toBe(0);
  });
});

describe('resolveSnap - priority order', () => {
  it('prefers wall over object and grid when multiple candidates are in range', () => {
    const neighbor: SnapNeighbor = {
      id: 'n1',
      position: new Vector3(4.9, 0, 0),
      yaw: 0,
      dims: unitDims,
    };
    const context = baseContext({ raycastWalls: wallAtX5, neighbors: [neighbor], gridSize: 0.1 });
    const result = resolveSnap(
      {
        rawPosition: new Vector3(4.85, 0, 0),
        rawYaw: 0,
        boundingSize: { width: 0.2, depth: 0.2, height: 1 },
      },
      context,
      null,
    );
    expect(result.snappedTo).toBe('wall');
  });

  it('prefers object over grid when no wall is in range', () => {
    const neighbor: SnapNeighbor = {
      id: 'n1',
      position: new Vector3(0, 0, 2),
      yaw: 0,
      dims: unitDims,
    };
    const context = baseContext({ neighbors: [neighbor], gridSize: 0.5 });
    // Moving object's +Z edge target = neighbor.z - 0.5 - 0.5 = 1.0; start 0.05m away (within
    // OBJECT_SNAP_DISTANCE) - a grid candidate at the same spot is also in range, so this
    // exercises priority, not just "some snap occurred".
    const result = resolveSnap(
      { rawPosition: new Vector3(0, 0, 1.05), rawYaw: 0, boundingSize: unitDims },
      context,
      null,
    );
    expect(result.snappedTo).toBe('object');
    expect(result.position.z).toBeCloseTo(1.0, 6);
  });

  it('falls back to grid snap when neither wall nor object is in range', () => {
    const context = baseContext({ gridSize: 0.5 });
    const result = resolveSnap(
      { rawPosition: new Vector3(1.05, 0, 0), rawYaw: 0, boundingSize: unitDims },
      context,
      null,
    );
    expect(result.snappedTo).toBe('grid');
    expect(result.position.x).toBeCloseTo(1.0, 6);
  });
});

describe('resolveSnap - object snap', () => {
  it('does not consider a neighbor whose yaw is neither parallel nor perpendicular', () => {
    const neighbor: SnapNeighbor = {
      id: 'n1',
      position: new Vector3(0, 0, 2),
      yaw: Math.PI / 4,
      dims: unitDims,
    };
    const context = baseContext({ neighbors: [neighbor] });
    const result = resolveSnap(
      { rawPosition: new Vector3(0, 0, 1.02), rawYaw: 0, boundingSize: unitDims },
      context,
      null,
    );
    expect(result.snappedTo).toBeNull();
  });

  it('respects OBJECT_SNAP_DISTANCE as the engage threshold', () => {
    const neighbor: SnapNeighbor = {
      id: 'n1',
      position: new Vector3(0, 0, 2),
      yaw: 0,
      dims: unitDims,
    };
    const context = baseContext({ neighbors: [neighbor] });
    const justOutside = resolveSnap(
      {
        rawPosition: new Vector3(0, 0, 1 - (OBJECT_SNAP_DISTANCE + 0.02)),
        rawYaw: 0,
        boundingSize: unitDims,
      },
      context,
      null,
    );
    expect(justOutside.snappedTo).toBeNull();
  });
});

describe('resolveSnap - hysteresis', () => {
  it('stays snapped once engaged, even after the raw input crosses the base threshold, until it crosses 1.5x it', () => {
    const context = baseContext({ gridSize: 0.2 }); // base threshold 0.1, hysteresis threshold 0.15
    let memory: SnapCandidateMemory | null = null;

    const engaged = resolveSnap(
      { rawPosition: new Vector3(1.0, 0, 0), rawYaw: 0, boundingSize: unitDims },
      context,
      memory,
    );
    expect(engaged.snappedTo).toBe('grid');
    expect(engaged.position.x).toBeCloseTo(1.0, 6);
    memory = engaged.memory;

    // 0.13m from the engaged target: past the base threshold (0.1) but within the hysteresis
    // threshold (0.15) - a fresh (non-hysteresis) search would jump to the 1.2 grid line instead.
    const stillStuck = resolveSnap(
      { rawPosition: new Vector3(1.13, 0, 0), rawYaw: 0, boundingSize: unitDims },
      context,
      memory,
    );
    expect(stillStuck.snappedTo).toBe('grid');
    expect(stillStuck.position.x).toBeCloseTo(1.0, 6); // stayed put - no flicker to 1.2
    memory = stillStuck.memory;

    // 0.35m away: past the hysteresis threshold - releases and re-searches fresh.
    const released = resolveSnap(
      { rawPosition: new Vector3(1.35, 0, 0), rawYaw: 0, boundingSize: unitDims },
      context,
      memory,
    );
    expect(released.snappedTo).toBe('grid');
    expect(released.position.x).toBeCloseTo(1.4, 6);
  });
});

describe('resolveSnap - Alt suspends every kind', () => {
  it('passes the raw pose through unchanged and clears memory when altSuspend is set', () => {
    const neighbor: SnapNeighbor = {
      id: 'n1',
      position: new Vector3(0, 0, 2),
      yaw: 0,
      dims: unitDims,
    };
    const context = baseContext({
      raycastWalls: wallAtX5,
      neighbors: [neighbor],
      gridSize: 0.1,
      altSuspend: true,
    });
    const previous: SnapCandidateMemory = { kind: 'grid', position: new Vector3(1, 0, 1), yaw: 0 };
    const result = resolveSnap(
      { rawPosition: new Vector3(1.02, 0, 1.02), rawYaw: 0.3, boundingSize: unitDims },
      context,
      previous,
    );
    expect(result).toEqual({
      position: new Vector3(1.02, 0, 1.02),
      yaw: 0.3,
      snappedTo: null,
      memory: null,
    });
  });
});

describe('rotation snap', () => {
  it('rotationSnapModeFromModifiers: Alt wins, then Shift, then default', () => {
    expect(rotationSnapModeFromModifiers(false, false)).toBe('default');
    expect(rotationSnapModeFromModifiers(true, false)).toBe('fine');
    expect(rotationSnapModeFromModifiers(false, true)).toBe('free');
    expect(rotationSnapModeFromModifiers(true, true)).toBe('free');
  });

  it('snapYaw rounds to the mode step, or passes through unrounded when free', () => {
    const raw = (10 * Math.PI) / 180; // 10 degrees
    expect(snapYaw(raw, 'default')).toBeCloseTo((15 * Math.PI) / 180, 6);
    expect(snapYaw(raw, 'fine')).toBeCloseTo((10 * Math.PI) / 180, 6);
    expect(snapYaw(raw, 'free')).toBeCloseTo(raw, 10);
  });

  it('exposes the expected increments', () => {
    expect(ROTATION_SNAP_DEFAULT).toBeCloseTo((15 * Math.PI) / 180, 6);
    expect(ROTATION_SNAP_FINE).toBeCloseTo((1 * Math.PI) / 180, 6);
  });
});

describe('thresholds sanity', () => {
  it('grid capture fraction is half a cell, wall/object distances match the plan', () => {
    expect(GRID_SNAP_CAPTURE_FRACTION).toBe(0.5);
    expect(WALL_SNAP_DISTANCE).toBeCloseTo(0.12, 6);
    expect(OBJECT_SNAP_DISTANCE).toBeGreaterThan(0);
  });
});
