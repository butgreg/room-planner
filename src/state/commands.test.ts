import { describe, expect, it } from 'vitest';
import type { Measurement, ParametricObject, PlacedObject, Transform, Vec3 } from '@/core/types';
import {
  applyCommand,
  type CommandDoc,
  createMeasurementCommand,
  createObjectCommand,
  deleteMeasurementCommand,
  deleteObjectCommand,
  renameMeasurementCommand,
  updateObjectCommand,
} from './commands';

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

function makeDoc(
  measurements: Record<string, Measurement> = {},
  objects: Record<string, PlacedObject> = {},
  objectOrder: string[] = Object.keys(objects),
): CommandDoc {
  return { measurements, objects, objectOrder };
}

describe('createMeasurementCommand / applyCommand', () => {
  it('inserts the measurement on do', () => {
    const measurement = makeMeasurement();
    const doc = makeDoc();
    const next = applyCommand(doc, createMeasurementCommand(measurement), 'do');
    expect(next.measurements.m1).toEqual(measurement);
    // Unrelated slices are untouched (same reference even).
    expect(next.objects).toBe(doc.objects);
  });

  it('removes the measurement on undo, restoring the exact prior doc', () => {
    const measurement = makeMeasurement();
    const doc = makeDoc();
    const command = createMeasurementCommand(measurement);
    const afterDo = applyCommand(doc, command, 'do');
    const afterUndo = applyCommand(afterDo, command, 'undo');
    expect(afterUndo.measurements).toEqual({});
  });
});

describe('deleteMeasurementCommand / applyCommand', () => {
  it('removes the measurement on do', () => {
    const measurement = makeMeasurement();
    const doc = makeDoc({ m1: measurement });
    const command = deleteMeasurementCommand(measurement);
    const next = applyCommand(doc, command, 'do');
    expect(next.measurements.m1).toBeUndefined();
  });

  it('restores the exact original measurement on undo', () => {
    const measurement = makeMeasurement({ name: 'Doorway' });
    const doc = makeDoc({ m1: measurement });
    const command = deleteMeasurementCommand(measurement);
    const afterDo = applyCommand(doc, command, 'do');
    const afterUndo = applyCommand(afterDo, command, 'undo');
    expect(afterUndo.measurements.m1).toEqual(measurement);
  });

  it('is a no-op (same reference) when the entity is already gone', () => {
    const doc = makeDoc();
    const command = deleteMeasurementCommand(makeMeasurement());
    const next = applyCommand(doc, command, 'do');
    expect(next.measurements).toBe(doc.measurements);
  });
});

describe('renameMeasurementCommand / applyCommand', () => {
  it('merges just the name field on do, leaving other fields untouched', () => {
    const measurement = makeMeasurement();
    const doc = makeDoc({ m1: measurement });
    const command = renameMeasurementCommand('m1', measurement.name, 'Doorway');
    const next = applyCommand(doc, command, 'do');
    expect(next.measurements.m1).toEqual({ ...measurement, name: 'Doorway' });
  });

  it('restores the original (possibly undefined) name on undo', () => {
    const measurement = makeMeasurement(); // name undefined
    const doc = makeDoc({ m1: measurement });
    const command = renameMeasurementCommand('m1', measurement.name, 'Doorway');
    const afterDo = applyCommand(doc, command, 'do');
    const afterUndo = applyCommand(afterDo, command, 'undo');
    expect(afterUndo.measurements.m1).toEqual(measurement);
    expect(afterUndo.measurements.m1?.name).toBeUndefined();
  });

  it('carries a stable mergeKey scoped to the entity id', () => {
    const a = renameMeasurementCommand('m1', undefined, 'A');
    const b = renameMeasurementCommand('m1', 'A', 'B');
    const c = renameMeasurementCommand('m2', undefined, 'A');
    expect(a.mergeKey).toBe(b.mergeKey);
    expect(a.mergeKey).not.toBe(c.mergeKey);
  });
});

describe('applyCommand round-trips', () => {
  it('create -> rename -> delete -> undo x3 restores the initial empty doc', () => {
    const measurement = makeMeasurement();
    let doc = makeDoc();

    const create = createMeasurementCommand(measurement);
    doc = applyCommand(doc, create, 'do');

    const rename = renameMeasurementCommand('m1', undefined, 'Doorway');
    doc = applyCommand(doc, rename, 'do');
    expect(doc.measurements.m1?.name).toBe('Doorway');

    const renamed = doc.measurements.m1 as Measurement;
    const remove = deleteMeasurementCommand(renamed);
    doc = applyCommand(doc, remove, 'do');
    expect(doc.measurements.m1).toBeUndefined();

    doc = applyCommand(doc, remove, 'undo');
    expect(doc.measurements.m1).toEqual(renamed);

    doc = applyCommand(doc, rename, 'undo');
    expect(doc.measurements.m1?.name).toBeUndefined();

    doc = applyCommand(doc, create, 'undo');
    expect(doc.measurements).toEqual({});
  });
});

describe('createObjectCommand / applyCommand', () => {
  it('inserts the object and appends its id to objectOrder on do', () => {
    const object = makeObject();
    const doc = makeDoc({}, { existing: makeObject({ id: 'existing' }) }, ['existing']);
    const next = applyCommand(doc, createObjectCommand(object), 'do');
    expect(next.objects.o1).toEqual(object);
    expect(next.objectOrder).toEqual(['existing', 'o1']);
    // Unrelated slices are untouched (same reference even).
    expect(next.measurements).toBe(doc.measurements);
  });

  it('removes the object and its id from objectOrder on undo', () => {
    const object = makeObject();
    const doc = makeDoc();
    const command = createObjectCommand(object);
    const afterDo = applyCommand(doc, command, 'do');
    const afterUndo = applyCommand(afterDo, command, 'undo');
    expect(afterUndo.objects).toEqual({});
    expect(afterUndo.objectOrder).toEqual([]);
  });
});

describe('deleteObjectCommand / applyCommand', () => {
  it('removes the object and its id from objectOrder on do', () => {
    const a = makeObject({ id: 'a' });
    const b = makeObject({ id: 'b' });
    const c = makeObject({ id: 'c' });
    const doc = makeDoc({}, { a, b, c }, ['a', 'b', 'c']);
    const command = deleteObjectCommand(b, 1);
    const next = applyCommand(doc, command, 'do');
    expect(next.objects.b).toBeUndefined();
    expect(next.objectOrder).toEqual(['a', 'c']);
  });

  it('re-inserts the object at its original objectOrder index on undo', () => {
    const a = makeObject({ id: 'a' });
    const b = makeObject({ id: 'b' });
    const c = makeObject({ id: 'c' });
    const doc = makeDoc({}, { a, b, c }, ['a', 'b', 'c']);
    const command = deleteObjectCommand(b, 1);
    const afterDo = applyCommand(doc, command, 'do');
    const afterUndo = applyCommand(afterDo, command, 'undo');
    expect(afterUndo.objects.b).toEqual(b);
    // Restored to the middle, not appended at the end.
    expect(afterUndo.objectOrder).toEqual(['a', 'b', 'c']);
  });

  it('is a no-op (same reference) when the entity is already gone', () => {
    const doc = makeDoc();
    const command = deleteObjectCommand(makeObject(), 0);
    const next = applyCommand(doc, command, 'do');
    expect(next.objects).toBe(doc.objects);
    expect(next.objectOrder).toBe(doc.objectOrder);
  });
});

describe('updateObjectCommand / applyCommand', () => {
  it('merges a transform patch on do, leaving other fields untouched', () => {
    const object = makeObject();
    const doc = makeDoc({}, { o1: object }, ['o1']);
    const before = object.transform;
    const after = makeTransform([1, 0, 2]);
    const command = updateObjectCommand('o1', { transform: before }, { transform: after });
    const next = applyCommand(doc, command, 'do');
    expect(next.objects.o1).toEqual({ ...object, transform: after });
    // objectOrder is untouched by a patch command.
    expect(next.objectOrder).toBe(doc.objectOrder);
  });

  it('restores the original transform on undo', () => {
    const object = makeObject();
    const doc = makeDoc({}, { o1: object }, ['o1']);
    const before = object.transform;
    const after = makeTransform([1, 0, 2]);
    const command = updateObjectCommand('o1', { transform: before }, { transform: after });
    const afterDo = applyCommand(doc, command, 'do');
    const afterUndo = applyCommand(afterDo, command, 'undo');
    expect(afterUndo.objects.o1).toEqual(object);
  });

  it('merges a params patch, matching the ParamForm-commit use case', () => {
    const object = makeObject();
    const doc = makeDoc({}, { o1: object }, ['o1']);
    const before = object.params;
    const after = { ...object.params, width: 0.9 };
    const command = updateObjectCommand('o1', { params: before }, { params: after });
    const next = applyCommand(doc, command, 'do');
    expect((next.objects.o1 as ParametricObject).params).toEqual(after);
    expect(next.objects.o1?.transform).toBe(object.transform);
  });

  it('carries the caller-supplied mergeKey (or none) rather than inventing one', () => {
    const withKey = updateObjectCommand('o1', {}, {}, 'updateObjectTransform:o1');
    const withoutKey = updateObjectCommand('o1', {}, {});
    expect(withKey.mergeKey).toBe('updateObjectTransform:o1');
    expect(withoutKey.mergeKey).toBeUndefined();
    expect('mergeKey' in withoutKey).toBe(false);
  });
});

describe('object command round-trips', () => {
  it('create -> update transform -> delete -> undo x3 restores the initial empty doc', () => {
    const object = makeObject();
    let doc = makeDoc();

    const create = createObjectCommand(object);
    doc = applyCommand(doc, create, 'do');
    expect(doc.objectOrder).toEqual(['o1']);

    const moved = makeTransform([2, 0, 0]);
    const update = updateObjectCommand('o1', { transform: object.transform }, { transform: moved });
    doc = applyCommand(doc, update, 'do');
    expect(doc.objects.o1?.transform).toEqual(moved);

    const moved1 = doc.objects.o1 as PlacedObject;
    const remove = deleteObjectCommand(moved1, doc.objectOrder.indexOf('o1'));
    doc = applyCommand(doc, remove, 'do');
    expect(doc.objects.o1).toBeUndefined();
    expect(doc.objectOrder).toEqual([]);

    doc = applyCommand(doc, remove, 'undo');
    expect(doc.objects.o1).toEqual(moved1);
    expect(doc.objectOrder).toEqual(['o1']);

    doc = applyCommand(doc, update, 'undo');
    expect(doc.objects.o1?.transform).toEqual(object.transform);

    doc = applyCommand(doc, create, 'undo');
    expect(doc.objects).toEqual({});
    expect(doc.objectOrder).toEqual([]);
  });
});
