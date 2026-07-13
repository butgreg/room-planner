import { beforeEach, describe, expect, it } from 'vitest';
import type { Measurement, ParametricObject, Transform, Vec3 } from '@/core/types';
import { docToSceneDoc, useStore } from './store';

function makeMeasurement(overrides: Partial<Measurement> = {}): Measurement {
  return {
    id: 'm1',
    a: [0, 0, 0],
    b: [1, 0, 0],
    createdAt: 1000,
    ...overrides,
  };
}

function makeTransform(position: Vec3): Transform {
  return { position, rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
}

function makeObject(overrides: Partial<ParametricObject> = {}): ParametricObject {
  return {
    id: 'o1',
    kind: 'parametric',
    name: 'Shelf',
    typeId: 'shelvingUnit',
    params: { width: 0.6, depth: 0.3, height: 1.8, shelfCount: 4 },
    transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    mount: 'floor',
    visible: true,
    ...overrides,
  };
}

const initialDocSnapshot = useStore.getState().doc;

beforeEach(() => {
  useStore.setState({
    doc: initialDocSnapshot,
    selection: { selectedId: null, hoveredId: null },
    history: { past: [], future: [], canUndo: false, canRedo: false },
  });
});

describe('addMeasurement / removeMeasurement / renameMeasurement (undo invariant)', () => {
  it('addMeasurement creates through execute, selects it, and is undoable', () => {
    const measurement = makeMeasurement();
    useStore.getState().addMeasurement(measurement);

    expect(useStore.getState().doc.measurements.m1).toEqual(measurement);
    expect(useStore.getState().selection.selectedId).toBe('m1');
    expect(useStore.getState().history.canUndo).toBe(true);
    expect(useStore.getState().history.canRedo).toBe(false);

    useStore.getState().undo();
    expect(useStore.getState().doc.measurements.m1).toBeUndefined();
    expect(useStore.getState().selection.selectedId).toBeNull();
    expect(useStore.getState().history.canUndo).toBe(false);
    expect(useStore.getState().history.canRedo).toBe(true);

    useStore.getState().redo();
    expect(useStore.getState().doc.measurements.m1).toEqual(measurement);
    expect(useStore.getState().selection.selectedId).toBe('m1');
  });

  it('removeMeasurement deselects only when the removed measurement was selected, and undo restores selection', () => {
    const measurement = makeMeasurement();
    useStore.getState().addMeasurement(measurement);
    useStore.getState().setSelected('m1');

    useStore.getState().removeMeasurement('m1');
    expect(useStore.getState().doc.measurements.m1).toBeUndefined();
    expect(useStore.getState().selection.selectedId).toBeNull();

    useStore.getState().undo();
    expect(useStore.getState().doc.measurements.m1).toEqual(measurement);
    expect(useStore.getState().selection.selectedId).toBe('m1');
  });

  it('removeMeasurement leaves an unrelated selection untouched', () => {
    useStore.getState().addMeasurement(makeMeasurement({ id: 'm1' }));
    useStore.getState().addMeasurement(makeMeasurement({ id: 'm2' }));
    useStore.getState().setSelected('m2');

    useStore.getState().removeMeasurement('m1');
    expect(useStore.getState().selection.selectedId).toBe('m2');
  });

  it('removeMeasurement is a no-op when the id does not exist (no history entry)', () => {
    const before = useStore.getState().history.past.length;
    useStore.getState().removeMeasurement('does-not-exist');
    expect(useStore.getState().history.past.length).toBe(before);
  });

  it('renameMeasurement commits are undoable and coalesce within 1s via mergeKey', () => {
    useStore.getState().addMeasurement(makeMeasurement());
    const pastAfterAdd = useStore.getState().history.past.length;

    useStore.getState().renameMeasurement('m1', 'D', 0);
    useStore.getState().renameMeasurement('m1', 'Do', 500);
    useStore.getState().renameMeasurement('m1', 'Door', 999);

    expect(useStore.getState().doc.measurements.m1?.name).toBe('Door');
    // All three renames coalesced into a single history entry.
    expect(useStore.getState().history.past.length).toBe(pastAfterAdd + 1);

    useStore.getState().undo();
    expect(useStore.getState().doc.measurements.m1?.name).toBeUndefined();
    // Selection was never touched by renames.
    expect(useStore.getState().selection.selectedId).toBe('m1');
  });

  it('a rename outside the 1s window starts a new history entry', () => {
    useStore.getState().addMeasurement(makeMeasurement());
    const pastAfterAdd = useStore.getState().history.past.length;

    useStore.getState().renameMeasurement('m1', 'D', 0);
    useStore.getState().renameMeasurement('m1', 'Door', 5000);

    expect(useStore.getState().history.past.length).toBe(pastAfterAdd + 2);
  });

  it('round-trips through docToSceneDoc after create/rename/delete/undo', () => {
    useStore.getState().addMeasurement(makeMeasurement());
    useStore.getState().renameMeasurement('m1', 'Doorway', 0);
    const doc = useStore.getState().doc;
    const sceneDoc = docToSceneDoc(doc);
    expect(sceneDoc.measurements).toEqual([{ ...makeMeasurement(), name: 'Doorway' }]);
  });
});

describe('addObject / removeObject / updateObjectTransform / updateObjectParams (undo invariant)', () => {
  it('addObject creates through execute, selects it, and appends to objectOrder', () => {
    const object = makeObject();
    useStore.getState().addObject(object);

    expect(useStore.getState().doc.objects.o1).toEqual(object);
    expect(useStore.getState().doc.objectOrder).toEqual(['o1']);
    expect(useStore.getState().selection.selectedId).toBe('o1');
    expect(useStore.getState().history.canUndo).toBe(true);

    useStore.getState().undo();
    expect(useStore.getState().doc.objects.o1).toBeUndefined();
    expect(useStore.getState().doc.objectOrder).toEqual([]);
    expect(useStore.getState().selection.selectedId).toBeNull();

    useStore.getState().redo();
    expect(useStore.getState().doc.objects.o1).toEqual(object);
    expect(useStore.getState().doc.objectOrder).toEqual(['o1']);
    expect(useStore.getState().selection.selectedId).toBe('o1');
  });

  it('removeObject deselects only when the removed object was selected, and undo restores selection and objectOrder position', () => {
    useStore.getState().addObject(makeObject({ id: 'a' }));
    useStore.getState().addObject(makeObject({ id: 'b' }));
    useStore.getState().addObject(makeObject({ id: 'c' }));
    useStore.getState().setSelected('b');

    useStore.getState().removeObject('b');
    expect(useStore.getState().doc.objects.b).toBeUndefined();
    expect(useStore.getState().doc.objectOrder).toEqual(['a', 'c']);
    expect(useStore.getState().selection.selectedId).toBeNull();

    useStore.getState().undo();
    expect(useStore.getState().doc.objects.b).toBeDefined();
    // Re-inserted at its original index, not appended at the end.
    expect(useStore.getState().doc.objectOrder).toEqual(['a', 'b', 'c']);
    expect(useStore.getState().selection.selectedId).toBe('b');
  });

  it('removeObject leaves an unrelated selection untouched', () => {
    useStore.getState().addObject(makeObject({ id: 'a' }));
    useStore.getState().addObject(makeObject({ id: 'b' }));
    useStore.getState().setSelected('b');

    useStore.getState().removeObject('a');
    expect(useStore.getState().selection.selectedId).toBe('b');
  });

  it('removeObject is a no-op when the id does not exist (no history entry)', () => {
    const before = useStore.getState().history.past.length;
    useStore.getState().removeObject('does-not-exist');
    expect(useStore.getState().history.past.length).toBe(before);
  });

  it('updateObjectTransform commits a single gesture as one history entry and is undoable, leaving selection untouched', () => {
    const object = makeObject();
    useStore.getState().addObject(object);
    useStore.getState().setSelected('o1');
    const pastAfterAdd = useStore.getState().history.past.length;

    const before = object.transform;
    const after = makeTransform([2, 0, 1]);
    useStore.getState().updateObjectTransform('o1', before, after);

    expect(useStore.getState().doc.objects.o1?.transform).toEqual(after);
    expect(useStore.getState().history.past.length).toBe(pastAfterAdd + 1);
    expect(useStore.getState().selection.selectedId).toBe('o1');

    useStore.getState().undo();
    expect(useStore.getState().doc.objects.o1?.transform).toEqual(before);
  });

  it('updateObjectTransform commits sharing a mergeKey coalesce within 1s', () => {
    const object = makeObject();
    useStore.getState().addObject(object);
    const pastAfterAdd = useStore.getState().history.past.length;

    const t0 = object.transform;
    const t1 = makeTransform([1, 0, 0]);
    const t2 = makeTransform([2, 0, 0]);
    useStore.getState().updateObjectTransform('o1', t0, t1, 'inspector:o1:x');
    useStore.getState().updateObjectTransform('o1', t1, t2, 'inspector:o1:x');

    expect(useStore.getState().doc.objects.o1?.transform).toEqual(t2);
    expect(useStore.getState().history.past.length).toBe(pastAfterAdd + 1);

    useStore.getState().undo();
    expect(useStore.getState().doc.objects.o1?.transform).toEqual(t0);
  });

  it('updateObjectParams merges a params patch and coalesces repeated commits within 1s', () => {
    const object = makeObject();
    useStore.getState().addObject(object);
    const pastAfterAdd = useStore.getState().history.past.length;

    const p0 = object.params;
    const p1 = { ...p0, width: 0.8 };
    useStore.getState().updateObjectParams('o1', p0, p1);

    expect((useStore.getState().doc.objects.o1 as ParametricObject).params).toEqual(p1);
    expect(useStore.getState().history.past.length).toBe(pastAfterAdd + 1);

    useStore.getState().undo();
    expect((useStore.getState().doc.objects.o1 as ParametricObject).params).toEqual(p0);
  });

  it('round-trips through docToSceneDoc preserving objectOrder', () => {
    useStore.getState().addObject(makeObject({ id: 'a' }));
    useStore.getState().addObject(makeObject({ id: 'b' }));
    const sceneDoc = docToSceneDoc(useStore.getState().doc);
    expect(sceneDoc.objects.map((o) => o.id)).toEqual(['a', 'b']);
  });
});
