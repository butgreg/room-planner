import { Box3, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import type { ParamValues } from '@/core/types';
import { tableDef } from './table';

function specDefault(id: string): number {
  const spec = tableDef.params.find((p) => p.id === id);
  if (!spec || (spec.kind !== 'length' && spec.kind !== 'count')) throw new Error(`bad spec ${id}`);
  return spec.default;
}

function specBound(id: string, bound: 'min' | 'max'): number {
  const spec = tableDef.params.find((p) => p.id === id);
  if (!spec || (spec.kind !== 'length' && spec.kind !== 'count')) throw new Error(`bad spec ${id}`);
  return spec[bound];
}

const materialDefault = (tableDef.params.find((p) => p.id === 'material') as { default: string })
  .default;

function withScale(scale: 'default' | 'min' | 'max'): ParamValues {
  if (scale === 'default') {
    return {
      width: specDefault('width'),
      depth: specDefault('depth'),
      height: specDefault('height'),
      legThickness: specDefault('legThickness'),
      material: materialDefault,
    };
  }
  return {
    width: specBound('width', scale),
    depth: specBound('depth', scale),
    height: specBound('height', scale),
    legThickness: specBound('legThickness', scale),
    material: materialDefault,
  };
}

describe('table', () => {
  for (const scale of ['default', 'min', 'max'] as const) {
    it(`produces finite, non-degenerate geometry at ${scale} params`, () => {
      const values = withScale(scale);
      const group = tableDef.generate(values);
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
      const group = tableDef.generate(values);
      const box3 = new Box3().setFromObject(group);
      const size = box3.getSize(box3.min.clone());
      const expected = tableDef.boundingSize(values);
      expect(size.x).toBeCloseTo(expected.width, 6);
      expect(size.z).toBeCloseTo(expected.depth, 6);
      expect(size.y).toBeCloseTo(expected.height, 6);
      expect(box3.min.y).toBeCloseTo(0, 6);
    });
  }

  it('produces exactly 4 leg meshes plus 1 tabletop mesh', () => {
    const values = withScale('default');
    const group = tableDef.generate(values);
    const meshCount = group.children.filter((c) => c instanceof Mesh).length;
    expect(meshCount).toBe(5);
  });

  it('legs stay within the tabletop footprint at all param extremes', () => {
    for (const scale of ['default', 'min', 'max'] as const) {
      const values = withScale(scale);
      const group = tableDef.generate(values);
      const box3 = new Box3().setFromObject(group);
      const expected = tableDef.boundingSize(values);
      expect(box3.max.x - box3.min.x).toBeLessThanOrEqual(expected.width + 1e-5);
      expect(box3.max.z - box3.min.z).toBeLessThanOrEqual(expected.depth + 1e-5);
    }
  });
});
