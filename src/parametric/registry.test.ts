import { Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { getParametricDef, listParametricDefs } from './registry';

describe('parametric registry', () => {
  it('resolves every registered def by typeId', () => {
    for (const def of listParametricDefs()) {
      expect(getParametricDef(def.typeId)).toBe(def);
    }
  });

  it('returns undefined for an unknown typeId', () => {
    expect(getParametricDef('doesNotExist')).toBeUndefined();
  });

  it('filters by category', () => {
    const storage = listParametricDefs('storage');
    expect(storage.every((def) => def.category === 'storage')).toBe(true);
    expect(storage.some((def) => def.typeId === 'shelvingUnit')).toBe(true);
  });

  it('includes the P3 defs: shelvingUnit, countertop, applianceBox', () => {
    const ids = listParametricDefs().map((def) => def.typeId);
    expect(ids).toEqual(expect.arrayContaining(['shelvingUnit', 'countertop', 'applianceBox']));
  });

  it('every def shares module-level material instances across repeated generate() calls', () => {
    for (const def of listParametricDefs()) {
      const values = Object.fromEntries(
        def.params.map((p) => [
          p.id,
          p.kind === 'enum' || p.kind === 'boolean' ? p.default : p.default,
        ]),
      );
      const groupA = def.generate(values);
      const groupB = def.generate(values);
      const materialsA = groupA.children
        .filter((c): c is Mesh => c instanceof Mesh)
        .map((m) => m.material);
      const materialsB = groupB.children
        .filter((c): c is Mesh => c instanceof Mesh)
        .map((m) => m.material);
      expect(materialsA.length).toBeGreaterThan(0);
      for (let i = 0; i < materialsA.length; i++) {
        expect(materialsA[i]).toBe(materialsB[i]);
      }
      // geometries, in contrast, must be fresh per call (never shared/merged).
      const geomsA = groupA.children
        .filter((c): c is Mesh => c instanceof Mesh)
        .map((m) => m.geometry);
      const geomsB = groupB.children
        .filter((c): c is Mesh => c instanceof Mesh)
        .map((m) => m.geometry);
      for (let i = 0; i < geomsA.length; i++) {
        expect(geomsA[i]).not.toBe(geomsB[i]);
      }
    }
  });
});
