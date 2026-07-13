import { describe, expect, it } from 'vitest';
import type { SceneDoc } from '@/core/types';
import { migrateSceneDoc } from './serialize';

function makeValidDoc(): SceneDoc {
  return {
    schemaVersion: 1,
    scan: null,
    objects: [
      {
        id: 'o1',
        kind: 'parametric',
        name: 'Shelf',
        typeId: 'shelvingUnit',
        params: { width: 0.6, depth: 0.3, height: 1.8, shelfCount: 4 },
        transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        mount: 'floor',
        visible: true,
      },
    ],
    measurements: [{ id: 'm1', a: [0, 0, 0], b: [1, 0, 0], createdAt: 1000 }],
    camera: { position: [1, 2, 3], target: [0, 0, 0] },
  };
}

describe('migrateSceneDoc', () => {
  it('round-trips a valid v1 doc unchanged', () => {
    const doc = makeValidDoc();
    expect(migrateSceneDoc(doc)).toEqual(doc);
  });

  it('round-trips a valid v1 doc with no scan/camera unchanged', () => {
    const doc: SceneDoc = {
      schemaVersion: 1,
      scan: null,
      objects: [],
      measurements: [],
      camera: null,
    };
    expect(migrateSceneDoc(doc)).toEqual(doc);
  });

  it('survives a JSON round-trip (as stored/loaded from idb-adjacent serialization)', () => {
    const doc = makeValidDoc();
    const roundTripped = JSON.parse(JSON.stringify(doc));
    expect(migrateSceneDoc(roundTripped)).toEqual(doc);
  });

  it('throws when schemaVersion is missing', () => {
    const { schemaVersion: _schemaVersion, ...rest } = makeValidDoc();
    expect(() => migrateSceneDoc(rest)).toThrow();
  });

  it('throws when schemaVersion is an unknown/future version', () => {
    const doc = { ...makeValidDoc(), schemaVersion: 2 };
    expect(() => migrateSceneDoc(doc)).toThrow();
  });

  it('throws when schemaVersion is the wrong type', () => {
    const doc = { ...makeValidDoc(), schemaVersion: '1' };
    expect(() => migrateSceneDoc(doc)).toThrow();
  });

  it('throws on garbage input: null', () => {
    expect(() => migrateSceneDoc(null)).toThrow();
  });

  it('throws on garbage input: a primitive', () => {
    expect(() => migrateSceneDoc('not a doc')).toThrow();
    expect(() => migrateSceneDoc(42)).toThrow();
    expect(() => migrateSceneDoc(undefined)).toThrow();
  });

  it('throws on garbage input: an unrelated object shape', () => {
    expect(() => migrateSceneDoc({ foo: 'bar' })).toThrow();
  });

  it('throws when objects is not an array', () => {
    const doc = { ...makeValidDoc(), objects: {} };
    expect(() => migrateSceneDoc(doc)).toThrow();
  });

  it('throws when measurements is not an array', () => {
    const doc = { ...makeValidDoc(), measurements: 'nope' };
    expect(() => migrateSceneDoc(doc)).toThrow();
  });

  it('does not silently coerce a malformed scan field', () => {
    const doc = { ...makeValidDoc(), scan: 'not-a-scan-object' };
    expect(() => migrateSceneDoc(doc)).toThrow();
  });
});
