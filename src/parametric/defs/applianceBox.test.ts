import { Box3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { ParamValues } from '@/core/types';
import { type AppliancePreset, applianceBoxDef } from './applianceBox';

function specDefault(id: string): number {
  const spec = applianceBoxDef.params.find((p) => p.id === id);
  if (spec?.kind !== 'length') throw new Error(`bad spec ${id}`);
  return spec.default;
}

function specBound(id: string, bound: 'min' | 'max'): number {
  const spec = applianceBoxDef.params.find((p) => p.id === id);
  if (spec?.kind !== 'length') throw new Error(`bad spec ${id}`);
  return spec[bound];
}

function withScale(scale: 'default' | 'min' | 'max'): ParamValues {
  const pick = (id: string) => (scale === 'default' ? specDefault(id) : specBound(id, scale));
  return {
    preset: 'fridge',
    width: pick('width'),
    depth: pick('depth'),
    height: pick('height'),
  };
}

describe('applianceBox', () => {
  for (const scale of ['default', 'min', 'max'] as const) {
    it(`produces finite, non-degenerate geometry at ${scale} params`, () => {
      const values = withScale(scale);
      const group = applianceBoxDef.generate(values);
      const box3 = new Box3().setFromObject(group);
      const size = box3.getSize(new Vector3());
      expect(Number.isFinite(size.x)).toBe(true);
      expect(size.x).toBeGreaterThan(0);
      expect(size.y).toBeGreaterThan(0);
      expect(size.z).toBeGreaterThan(0);
    });

    it(`boundingSize matches actual bbox at ${scale} params`, () => {
      const values = withScale(scale);
      const group = applianceBoxDef.generate(values);
      const box3 = new Box3().setFromObject(group);
      const size = box3.getSize(new Vector3());
      const expected = applianceBoxDef.boundingSize(values);
      expect(size.x).toBeCloseTo(expected.width, 6);
      expect(size.z).toBeCloseTo(expected.depth, 6);
      expect(size.y).toBeCloseTo(expected.height, 6);
      expect(box3.min.y).toBeCloseTo(0, 6);
    });
  }

  it('onParamChange rewrites width/depth/height per preset', () => {
    const presets: { preset: AppliancePreset; width: number; depth: number; height: number }[] = [
      { preset: 'fridge', width: 0.9, depth: 0.75, height: 1.8 },
      { preset: 'washer', width: 0.6, depth: 0.6, height: 0.85 },
      { preset: 'dishwasher', width: 0.6, depth: 0.6, height: 0.85 },
      { preset: 'range', width: 0.76, depth: 0.65, height: 0.9 },
    ];
    for (const expected of presets) {
      const before: ParamValues = { preset: expected.preset, width: 0.1, depth: 0.1, height: 0.1 };
      const after = applianceBoxDef.onParamChange?.('preset', before);
      expect(after).toBeDefined();
      expect(after?.width).toBe(expected.width);
      expect(after?.depth).toBe(expected.depth);
      expect(after?.height).toBe(expected.height);
    }
  });

  it('onParamChange is a no-op when a different param changed', () => {
    const values: ParamValues = { preset: 'fridge', width: 1.23, depth: 0.5, height: 0.7 };
    const result = applianceBoxDef.onParamChange?.('width', values);
    expect(result).toEqual(values);
  });
});
