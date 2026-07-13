// Simple four-legged table: a tabletop slab plus four square-section legs inset from the edges.
// Tabletop thickness is a fixed constant (not a user param, matching the spec's param list).

import { Group, Mesh } from 'three';
import type { Dims, ParametricDef, ParamSpec, ParamValues } from '@/core/types';
import { box } from '../geo';
import { type WoodMaterialId, woodMaterials } from '../materials';

const TABLETOP_THICKNESS = 0.04;
const LEG_INSET = 0.04; // gap between the leg's outer face and the tabletop edge

const params: ParamSpec[] = [
  { kind: 'length', id: 'width', label: 'Width', min: 0.4, max: 2.2, step: 0.01, default: 1.2 },
  { kind: 'length', id: 'depth', label: 'Depth', min: 0.4, max: 1.2, step: 0.01, default: 0.7 },
  {
    kind: 'length',
    id: 'height',
    label: 'Height',
    min: 0.4,
    max: 0.9,
    step: 0.01,
    default: 0.75,
  },
  {
    kind: 'length',
    id: 'legThickness',
    label: 'Leg Thickness',
    min: 0.03,
    max: 0.08,
    step: 0.005,
    default: 0.05,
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
    default: 'oak',
  },
];

function readDims(values: ParamValues): {
  width: number;
  depth: number;
  height: number;
  legThickness: number;
} {
  return {
    width: values.width as number,
    depth: values.depth as number,
    height: values.height as number,
    legThickness: values.legThickness as number,
  };
}

function boundingSize(values: ParamValues): Dims {
  const { width, depth, height } = readDims(values);
  return { width, depth, height };
}

function generate(values: ParamValues): Group {
  const { width, depth, height, legThickness } = readDims(values);
  const materialId = (values.material as WoodMaterialId) ?? 'oak';
  const material = woodMaterials[materialId] ?? woodMaterials.oak;

  const group = new Group();

  const legHeight = height - TABLETOP_THICKNESS;
  const legX = width / 2 - LEG_INSET - legThickness / 2;
  const legZ = depth / 2 - LEG_INSET - legThickness / 2;
  const legCenterY = legHeight / 2;

  const legPositions: [number, number][] = [
    [-legX, -legZ],
    [legX, -legZ],
    [-legX, legZ],
    [legX, legZ],
  ];
  for (const [x, z] of legPositions) {
    const leg = new Mesh(box(legThickness, legThickness, legHeight, [x, legCenterY, z]), material);
    group.add(leg);
  }

  const tabletopY = height - TABLETOP_THICKNESS / 2;
  const tabletop = new Mesh(box(width, depth, TABLETOP_THICKNESS, [0, tabletopY, 0]), material);
  group.add(tabletop);

  return group;
}

export const tableDef: ParametricDef = {
  typeId: 'table',
  label: 'Table',
  category: 'furniture',
  params,
  generate,
  boundingSize,
};
