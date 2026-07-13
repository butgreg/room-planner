import { Box3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { ParamValues } from '@/core/types';
import { countertopDef } from './countertop';

function specDefault(id: string): number {
  const spec = countertopDef.params.find((p) => p.id === id);
  if (spec?.kind !== 'length') throw new Error(`bad spec ${id}`);
  return spec.default;
}

function specBound(id: string, bound: 'min' | 'max'): number {
  const spec = countertopDef.params.find((p) => p.id === id);
  if (spec?.kind !== 'length') throw new Error(`bad spec ${id}`);
  return spec[bound];
}

const materialDefault = (
  countertopDef.params.find((p) => p.id === 'material') as { default: string }
).default;

function withScale(scale: 'default' | 'min' | 'max'): ParamValues {
  const pick = (id: string) => (scale === 'default' ? specDefault(id) : specBound(id, scale));
  return {
    width: pick('width'),
    depth: pick('depth'),
    height: pick('height'),
    material: materialDefault,
  };
}

describe('countertop', () => {
  for (const scale of ['default', 'min', 'max'] as const) {
    it(`produces finite, non-degenerate geometry at ${scale} params`, () => {
      const values = withScale(scale);
      const group = countertopDef.generate(values);
      const box3 = new Box3().setFromObject(group);
      const size = box3.getSize(new Vector3());
      expect(Number.isFinite(size.x)).toBe(true);
      expect(size.x).toBeGreaterThan(0);
      expect(size.y).toBeGreaterThan(0);
      expect(size.z).toBeGreaterThan(0);
    });

    it(`boundingSize matches actual bbox at ${scale} params`, () => {
      const values = withScale(scale);
      const group = countertopDef.generate(values);
      const box3 = new Box3().setFromObject(group);
      const size = box3.getSize(new Vector3());
      const expected = countertopDef.boundingSize(values);
      expect(size.x).toBeCloseTo(expected.width, 6);
      expect(size.z).toBeCloseTo(expected.depth, 6);
      expect(size.y).toBeCloseTo(expected.height, 6);
      expect(box3.min.y).toBeCloseTo(0, 6);
    });
  }
});
