// Open shelving unit: two vertical side panels, a back panel, and `shelfCount` evenly spaced
// horizontal shelves. v1 keeps it simple - no toe kick, shelves run floor (y=0) to top (y=height).

import { Group, Mesh } from 'three';
import type { Dims, ParametricDef, ParamSpec, ParamValues } from '@/core/types';
import { panel } from '../geo';
import { type WoodMaterialId, woodMaterials } from '../materials';

const SIDE_THICKNESS = 0.018; // 18mm panel stock
const BACK_THICKNESS = 0.009; // 9mm back panel
const SHELF_THICKNESS = 0.018;

const params: ParamSpec[] = [
  { kind: 'length', id: 'width', label: 'Width', min: 0.3, max: 2.0, step: 0.01, default: 0.9 },
  { kind: 'length', id: 'depth', label: 'Depth', min: 0.2, max: 0.6, step: 0.01, default: 0.3 },
  { kind: 'length', id: 'height', label: 'Height', min: 0.5, max: 2.4, step: 0.01, default: 1.8 },
  { kind: 'count', id: 'shelfCount', label: 'Shelves', min: 1, max: 10, default: 4 },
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
  shelfCount: number;
} {
  return {
    width: values.width as number,
    depth: values.depth as number,
    height: values.height as number,
    shelfCount: values.shelfCount as number,
  };
}

function boundingSize(values: ParamValues): Dims {
  const { width, depth, height } = readDims(values);
  return { width, depth, height };
}

function generate(values: ParamValues): Group {
  const { width, depth, height, shelfCount } = readDims(values);
  const materialId = (values.material as WoodMaterialId) ?? 'oak';
  const material = woodMaterials[materialId] ?? woodMaterials.oak;

  const group = new Group();

  const sideX = width / 2 - SIDE_THICKNESS / 2;
  const sideCenterY = height / 2;

  const leftSide = new Mesh(
    panel(SIDE_THICKNESS, depth, height, [-sideX, sideCenterY, 0]),
    material,
  );
  const rightSide = new Mesh(
    panel(SIDE_THICKNESS, depth, height, [sideX, sideCenterY, 0]),
    material,
  );
  group.add(leftSide, rightSide);

  const backZ = -depth / 2 + BACK_THICKNESS / 2;
  const back = new Mesh(
    panel(width - 2 * SIDE_THICKNESS, BACK_THICKNESS, height, [0, sideCenterY, backZ]),
    material,
  );
  group.add(back);

  const shelfWidth = width - 2 * SIDE_THICKNESS;
  const halfShelf = SHELF_THICKNESS / 2;
  for (let i = 0; i < shelfCount; i++) {
    // Evenly spaced from the base (y=0) to the top (y=height), inclusive of both ends when
    // shelfCount === 1 lands it mid-height; for shelfCount > 1 the first shelf sits at y=0 and
    // the last at y=height. Clamp the center so the shelf's own thickness never pokes outside
    // the [0, height] bbox already established by the side panels - boundingSize() must match
    // the generated geometry exactly.
    const t = shelfCount === 1 ? 0.5 : i / (shelfCount - 1);
    const shelfCenterY = Math.min(Math.max(t * height, halfShelf), height - halfShelf);
    const shelf = new Mesh(
      panel(shelfWidth, depth, SHELF_THICKNESS, [0, shelfCenterY, 0]),
      material,
    );
    group.add(shelf);
  }

  return group;
}

export const shelvingUnitDef: ParametricDef = {
  typeId: 'shelvingUnit',
  label: 'Shelving Unit',
  category: 'storage',
  params,
  generate,
  boundingSize,
};
