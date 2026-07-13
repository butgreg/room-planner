// A single slab: width x depth footprint, "height" IS the slab's thickness (per the shared
// generator convention - y=0 at the base, so a slab of thickness `height` spans y=[0, height]).
// v1 keeps this a single box; no integrated sink/backsplash cutouts.

import { Group, Mesh } from 'three';
import type { Dims, ParametricDef, ParamSpec, ParamValues } from '@/core/types';
import { box } from '../geo';
import { type WoodMaterialId, woodMaterials } from '../materials';

const params: ParamSpec[] = [
  { kind: 'length', id: 'width', label: 'Width', min: 0.3, max: 4.0, step: 0.01, default: 1.8 },
  { kind: 'length', id: 'depth', label: 'Depth', min: 0.3, max: 1.0, step: 0.01, default: 0.6 },
  {
    kind: 'length',
    id: 'height',
    label: 'Thickness',
    min: 0.02,
    max: 0.06,
    step: 0.005,
    default: 0.04,
  },
  {
    kind: 'enum',
    id: 'material',
    label: 'Material',
    options: [
      { value: 'oak', label: 'Oak' },
      { value: 'walnut', label: 'Walnut' },
      { value: 'whiteLaminate', label: 'White Laminate' },
    ],
    default: 'whiteLaminate',
  },
];

function readDims(values: ParamValues): { width: number; depth: number; height: number } {
  return {
    width: values.width as number,
    depth: values.depth as number,
    height: values.height as number,
  };
}

function boundingSize(values: ParamValues): Dims {
  return readDims(values);
}

function generate(values: ParamValues): Group {
  const { width, depth, height } = readDims(values);
  const materialId = (values.material as WoodMaterialId) ?? 'whiteLaminate';
  const material = woodMaterials[materialId] ?? woodMaterials.whiteLaminate;

  const group = new Group();
  const slab = new Mesh(box(width, depth, height, [0, height / 2, 0]), material);
  group.add(slab);
  return group;
}

export const countertopDef: ParametricDef = {
  typeId: 'countertop',
  label: 'Countertop',
  category: 'kitchen',
  params,
  generate,
  boundingSize,
};
