import { Box3, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import type { ParamValues } from '@/core/types';
import { shelvingUnitDef } from './shelvingUnit';

function specDefault(id: string): number {
  const spec = shelvingUnitDef.params.find((p) => p.id === id);
  if (!spec || (spec.kind !== 'length' && spec.kind !== 'count')) throw new Error(`bad spec ${id}`);
  return spec.default;
}

function specBound(id: string, bound: 'min' | 'max'): number {
  const spec = shelvingUnitDef.params.find((p) => p.id === id);
  if (!spec || (spec.kind !== 'length' && spec.kind !== 'count')) throw new Error(`bad spec ${id}`);
  return spec[bound];
}

const materialDefault = (
  shelvingUnitDef.params.find((p) => p.id === 'material') as { default: string }
).default;

function withScale(scale: 'default' | 'min' | 'max'): ParamValues {
  if (scale === 'default') {
    return {
      width: specDefault('width'),
      depth: specDefault('depth'),
      height: specDefault('height'),
      shelfCount: specDefault('shelfCount'),
      material: materialDefault,
    };
  }
  return {
    width: specBound('width', scale),
    depth: specBound('depth', scale),
    height: specBound('height', scale),
    shelfCount: specBound('shelfCount', scale),
    material: materialDefault,
  };
}

describe('shelvingUnit', () => {
  for (const scale of ['default', 'min', 'max'] as const) {
    it(`produces finite, non-degenerate geometry at ${scale} params`, () => {
      const values = withScale(scale);
      const group = shelvingUnitDef.generate(values);
      const box3 = new Box3().setFromObject(group);
      expect(Number.isFinite(box3.min.x)).toBe(true);
      expect(Number.isFinite(box3.max.x)).toBe(true);
      const size = box3.getSize(box3.min.clone());
      expect(size.x).toBeGreaterThan(0);
      expect(size.y).toBeGreaterThan(0);
      expect(size.z).toBeGreaterThan(0);
    });

    it(`boundingSize matches actual bbox at ${scale} params`, () => {
      const values = withScale(scale);
      const group = shelvingUnitDef.generate(values);
      const box3 = new Box3().setFromObject(group);
      const size = box3.getSize(box3.min.clone());
      const expected = shelvingUnitDef.boundingSize(values);
      expect(size.x).toBeCloseTo(expected.width, 6);
      expect(size.z).toBeCloseTo(expected.depth, 6);
      expect(size.y).toBeCloseTo(expected.height, 6);
      expect(box3.min.y).toBeCloseTo(0, 6);
    });
  }

  it('shelfCount N produces exactly N shelf meshes', () => {
    for (const shelfCount of [1, 3, 10]) {
      const values: ParamValues = {
        width: specDefault('width'),
        depth: specDefault('depth'),
        height: specDefault('height'),
        shelfCount,
        material: materialDefault,
      };
      const group = shelvingUnitDef.generate(values);
      // group = 2 sides + 1 back + N shelves
      const meshCount = group.children.filter((c) => c instanceof Mesh).length;
      expect(meshCount).toBe(3 + shelfCount);
    }
  });
});
