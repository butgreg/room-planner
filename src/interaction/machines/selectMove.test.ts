import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Dims } from '../mathUtils';
import type { ObjectRaycastHit } from '../raycast';
import type { SnapContext } from '../snapping';
import {
  createSelectMoveMachine,
  initialSelectMoveState,
  type SelectMoveState,
} from './selectMove';

const dims: Dims = { width: 1, depth: 1, height: 1 };
const noSnap: SnapContext = {
  raycastWalls: () => null,
  neighbors: [],
  gridSize: null,
  altSuspend: true,
};
const down = new Vector3(0, -1, 0);

const bodyHit: ObjectRaycastHit = {
  objectId: 'obj-1',
  part: 'body',
  point: new Vector3(2, 0, 3),
  normal: new Vector3(0, 1, 0),
};

const ringHit: ObjectRaycastHit = {
  objectId: 'obj-1',
  part: 'rotate-ring',
  point: new Vector3(0.5, 0.02, 0),
  normal: new Vector3(0, 1, 0),
};

function pointerDownAt(
  screen: { x: number; y: number },
  origin: Vector3,
  hit: ObjectRaycastHit,
  objectPose = { position: new Vector3(2, 0, 3), yaw: 0 },
) {
  return {
    type: 'pointer-down' as const,
    screen,
    origin,
    direction: down,
    hit,
    objectPose,
    boundingSize: dims,
  };
}

describe('select/move machine - click vs drag on a placed object', () => {
  it('a click (no movement) selects the object and commits no transform change', () => {
    const reduce = createSelectMoveMachine();
    const downResult = reduce(
      initialSelectMoveState,
      pointerDownAt({ x: 100, y: 100 }, new Vector3(2, 5, 3), bodyHit),
    );
    expect(downResult.effects).toContainEqual({ type: 'select', objectId: 'obj-1' });

    const upResult = reduce(downResult.state, { type: 'pointer-up' });
    expect(upResult.state).toEqual({ phase: 'idle' });
    expect(upResult.effects).toEqual([]); // no commit-move for a plain click
  });

  it('a click-drag past the threshold moves the object and commits exactly one command at pointerup', () => {
    const reduce = createSelectMoveMachine();
    let state: SelectMoveState = initialSelectMoveState;

    const downResult = reduce(
      state,
      pointerDownAt({ x: 100, y: 100 }, new Vector3(2, 5, 3), bodyHit),
    );
    state = downResult.state;

    // Several pointermove events during the drag - only the LAST one's commit matters.
    const moveOrigins = [
      new Vector3(2.1, 5, 3),
      new Vector3(2.3, 5, 3.1),
      new Vector3(2.5, 5, 3.2),
    ];
    let transientMoveCount = 0;
    for (const origin of moveOrigins) {
      const moveResult = reduce(state, {
        type: 'pointer-move',
        screen: { x: 120, y: 100 }, // past the 4px threshold
        origin,
        direction: down,
        shift: false,
        snapContext: noSnap,
      });
      state = moveResult.state;
      transientMoveCount += moveResult.effects.filter((e) => e.type === 'transient-move').length;
    }
    expect(transientMoveCount).toBe(moveOrigins.length);

    const upResult = reduce(state, { type: 'pointer-up' });
    const commits = upResult.effects.filter((e) => e.type === 'commit-move');
    expect(commits).toHaveLength(1);
    if (commits[0]?.type === 'commit-move') {
      expect(commits[0].objectId).toBe('obj-1');
      expect(commits[0].before.position).toEqual(new Vector3(2, 0, 3));
      expect(commits[0].after.position).toEqual(new Vector3(2.5, 0, 3.2));
    }
    expect(upResult.state).toEqual({ phase: 'idle' });
  });
});

describe('select/move machine - click-miss deselects', () => {
  it('emits select:null when the gesture missed every object', () => {
    const reduce = createSelectMoveMachine();
    const result = reduce(initialSelectMoveState, { type: 'click-miss' });
    expect(result.effects).toEqual([{ type: 'select', objectId: null }]);
    expect(result.state).toEqual({ phase: 'idle' });
  });
});

describe('select/move machine - Esc mid-drag reverts with no history entry', () => {
  it('emits `revert` + `cancelled` and never a commit-move', () => {
    const reduce = createSelectMoveMachine();
    let state: SelectMoveState = initialSelectMoveState;

    const downResult = reduce(
      state,
      pointerDownAt({ x: 100, y: 100 }, new Vector3(2, 5, 3), bodyHit),
    );
    state = downResult.state;
    const moveResult = reduce(state, {
      type: 'pointer-move',
      screen: { x: 130, y: 100 },
      origin: new Vector3(2.5, 5, 3.2),
      direction: down,
      shift: false,
      snapContext: noSnap,
    });
    state = moveResult.state;

    const cancelResult = reduce(state, { type: 'cancel' });
    expect(cancelResult.effects).toEqual([{ type: 'revert' }, { type: 'cancelled' }]);
    expect(cancelResult.state).toEqual({ phase: 'idle' });

    const allEffects = [...downResult.effects, ...moveResult.effects, ...cancelResult.effects];
    expect(allEffects.some((e) => e.type === 'commit-move')).toBe(false);
  });
});

describe('select/move machine - rotate via the ring', () => {
  it('drags yaw with the default 15 degree snap', () => {
    const reduce = createSelectMoveMachine();
    const objectPose = { position: new Vector3(0, 0, 0), yaw: 0 };

    let state: SelectMoveState = initialSelectMoveState;
    const downResult = reduce(
      state,
      pointerDownAt({ x: 100, y: 100 }, new Vector3(0, 5, 1), ringHit, objectPose),
    );
    state = downResult.state;
    expect(downResult.effects).toEqual([]); // no select effect for a ring grab (already selected)

    const moveResult = reduce(state, {
      type: 'pointer-move',
      screen: { x: 140, y: 100 }, // past threshold
      origin: new Vector3(1, 5, 2),
      direction: down,
      shift: false,
      snapContext: { ...noSnap, altSuspend: false },
    });
    // pointerAngle = atan2(1, 2) ~= 26.565 deg -> rounds to nearest 15 deg = 30 deg.
    const rotateEffect = moveResult.effects.find((e) => e.type === 'transient-rotate');
    if (rotateEffect?.type !== 'transient-rotate') throw new Error('expected transient-rotate');
    expect(rotateEffect.yaw).toBeCloseTo((30 * Math.PI) / 180, 4);

    const upResult = reduce(moveResult.state, { type: 'pointer-up' });
    const commits = upResult.effects.filter((e) => e.type === 'commit-rotate');
    expect(commits).toHaveLength(1);
  });

  it('Shift fine-snaps to 1 degree, Alt goes free (unrounded)', () => {
    const reduce = createSelectMoveMachine();
    const objectPose = { position: new Vector3(0, 0, 0), yaw: 0 };
    const rawAngle = Math.atan2(1, 2);

    const downFine = reduce(
      initialSelectMoveState,
      pointerDownAt({ x: 100, y: 100 }, new Vector3(0, 5, 1), ringHit, objectPose),
    );
    const fineMove = reduce(downFine.state, {
      type: 'pointer-move',
      screen: { x: 140, y: 100 },
      origin: new Vector3(1, 5, 2),
      direction: down,
      shift: true,
      snapContext: { ...noSnap, altSuspend: false },
    });
    const fineEffect = fineMove.effects.find((e) => e.type === 'transient-rotate');
    if (fineEffect?.type !== 'transient-rotate') throw new Error('expected transient-rotate');
    expect(fineEffect.yaw).toBeCloseTo(Math.round(rawAngle / (Math.PI / 180)) * (Math.PI / 180), 6);

    const downFree = reduce(
      initialSelectMoveState,
      pointerDownAt({ x: 100, y: 100 }, new Vector3(0, 5, 1), ringHit, objectPose),
    );
    const freeMove = reduce(downFree.state, {
      type: 'pointer-move',
      screen: { x: 140, y: 100 },
      origin: new Vector3(1, 5, 2),
      direction: down,
      shift: false,
      snapContext: { ...noSnap, altSuspend: true },
    });
    const freeEffect = freeMove.effects.find((e) => e.type === 'transient-rotate');
    if (freeEffect?.type !== 'transient-rotate') throw new Error('expected transient-rotate');
    expect(freeEffect.yaw).toBeCloseTo(rawAngle, 6);
  });
});

describe('select/move machine - rotate-nudge', () => {
  it('nudges by the default 15 degree increment, or 1 degree with Shift, as a single command', () => {
    const reduce = createSelectMoveMachine();
    const position = new Vector3(0, 0, 0);

    const defaultNudge = reduce(initialSelectMoveState, {
      type: 'rotate-nudge',
      direction: 1,
      shift: false,
      objectId: 'obj-1',
      position,
      currentYaw: 0,
    });
    expect(defaultNudge.effects).toEqual([
      {
        type: 'commit-rotate',
        objectId: 'obj-1',
        before: { position, yaw: 0 },
        after: { position, yaw: Math.PI / 12 },
      },
    ]);

    const fineNudge = reduce(initialSelectMoveState, {
      type: 'rotate-nudge',
      direction: -1,
      shift: true,
      objectId: 'obj-1',
      position,
      currentYaw: 0,
    });
    const commit = fineNudge.effects[0];
    if (commit?.type !== 'commit-rotate') throw new Error('expected commit-rotate');
    expect(commit.after.yaw).toBeCloseTo(-Math.PI / 180, 6);
  });
});
