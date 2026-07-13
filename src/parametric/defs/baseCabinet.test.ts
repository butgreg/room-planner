import { Box3, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import type { ParamValues } from '@/core/types';
import { baseCabinetDef } from './baseCabinet';

function specDefault(id: string): number {
  const spec = baseCabinetDef.params.find((p) => p.id === id);
  if (!spec || (spec.kind !== 'length' && spec.kind !== 'count')) throw new Error(`bad spec ${id}`);
  return spec.default;
}

function specBound(id: string, bound: 'min' | 'max'): number {
  const spec = baseCabinetDef.params.find((p) => p.id === id);
  if (!spec || (spec.kind !== 'length' && spec.kind !== 'count')) throw new Error(`bad spec ${id}`);
  return spec[bound];
}

const materialDefault = (
  baseCabinetDef.params.find((p) => p.id === 'material') as { default: string }
).default;

function withScale(scale: 'default' | 'min' | 'max'): ParamValues {
  if (scale === 'default') {
    return {
      width: specDefault('width'),
      depth: specDefault('depth'),
      height: specDefault('height'),
      doorCount: specDefault('doorCount'),
      material: materialDefault,
    };
  }
  return {
    width: specBound('width', scale),
    depth: specBound('depth', scale),
    height: specBound('height', scale),
    doorCount: specBound('doorCount', scale),
    material: materialDefault,
  };
}

describe('baseCabinet', () => {
  for (const scale of ['default', 'min', 'max'] as const) {
    it(`produces finite, non-degenerate geometry at ${scale} params`, () => {
      const values = withScale(scale);
      const group = baseCabinetDef.generate(values);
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
      const group = baseCabinetDef.generate(values);
      const box3 = new Box3().setFromObject(group);
      const size = box3.getSize(box3.min.clone());
      const expected = baseCabinetDef.boundingSize(values);
      expect(size.x).toBeCloseTo(expected.width, 6);
      expect(size.z).toBeCloseTo(expected.depth, 6);
      expect(size.y).toBeCloseTo(expected.height, 6);
      expect(box3.min.y).toBeCloseTo(0, 6);
    });
  }

  it('doorCount 1 produces a single door slab, doorCount 2 produces two', () => {
    for (const doorCount of [1, 2]) {
      const values: ParamValues = {
        width: specDefault('width'),
        depth: specDefault('depth'),
        height: specDefault('height'),
        doorCount,
        material: materialDefault,
      };
      const group = baseCabinetDef.generate(values);
      // group = 2 sides + back + bottom + toe kick + doorCount door(s)
      const meshCount = group.children.filter((c) => c instanceof Mesh).length;
      expect(meshCount).toBe(5 + doorCount);
    }
  });

  it('has a toe kick trim recessed behind the front face', () => {
    const values = withScale('default');
    const group = baseCabinetDef.generate(values);
    const depth = specDefault('depth');
    // The toe kick trim is the mesh whose y-extent sits within [0, toeKickHeight]; its front face
    // (max z) should be set back from the cabinet's front face (max z of the whole bbox).
    const overallBox3 = new Box3().setFromObject(group);
    let toeKick: Mesh | undefined;
    for (const child of group.children) {
      if (!(child instanceof Mesh)) continue;
      const b = new Box3().setFromObject(child);
      if (b.max.y <= 0.1001 && b.min.y >= -1e-6) {
        toeKick = child;
        break;
      }
    }
    expect(toeKick).toBeDefined();
    if (toeKick) {
      const b = new Box3().setFromObject(toeKick);
      expect(b.max.z).toBeLessThan(overallBox3.max.z - 0.01);
      expect(overallBox3.max.z).toBeCloseTo(depth / 2, 6);
    }
  });
});
